import type { Track } from "../../types";
import { requireBridge } from "../../lib/bridge";
import { silenceAudio, syncPlaybackAudio } from "../../lib/audio";
import { playbackAudioAllowed, setPlaybackAudioAllowed } from "../../lib/playback-audio-gate";
import { usePlayer } from "../../stores/player";
import { usePlayback } from "../../stores/playback";
import { useSettings } from "../../stores/settings";
import { useUI } from "../../stores/ui";
import { inRoom } from "../../stores/room";
import type { PlaybackAudioAdapter, PlaybackCommandReceipt, PlaybackLocalState, PlaybackState, PlaybackSnapshot } from "./types";
import { PlaybackSyncService, playbackError } from "./service";
import { isPlaybackInternal, routePlaybackIntent, setPlaybackIntentHandler, withPlaybackInternal, type PlaybackIntent } from "./intent";

let service: PlaybackSyncService | null = null;
let startTask: Promise<void> | null = null;
let generation = 0;
let routingInstalled = false;
let publishTimer: ReturnType<typeof setTimeout> | null = null;
let intentTask: Promise<void> = Promise.resolve();
let pendingVolume: PlaybackIntent | null = null;
let volumeDrainQueued = false;
const receiptListeners = new Set<(receipt: PlaybackCommandReceipt) => void>();

export function onPlaybackReceipt(listener: (receipt: PlaybackCommandReceipt) => void): () => void {
  receiptListeners.add(listener);
  return () => receiptListeners.delete(listener);
}

function wireTrack(track: Track): Track {
  const { id, title, artist, duration, album, albumId, artistId, explicit, episode } = track;
  return {
    id, title, artist, duration, thumb: track.thumb.startsWith("https://") ? track.thumb : "",
    ...(album !== undefined ? { album } : {}), ...(albumId !== undefined ? { albumId } : {}),
    ...(artistId !== undefined ? { artistId } : {}), ...(explicit !== undefined ? { explicit } : {}),
    ...(episode !== undefined ? { episode } : {}),
    ...(track.artistImage?.startsWith("https://") ? { artistImage: track.artistImage } : {}),
    ...(id.startsWith("local:") ? { originDeviceId: track.originDeviceId ?? usePlayback.getState().deviceId ?? undefined } : {}),
  };
}

function snapshot(): PlaybackSnapshot {
  const state = usePlayer.getState();
  return {
    queue: state.queue.map(wireTrack), index: state.queue.length ? state.index : 0,
    positionMs: Math.round(Math.max(0, state.position) * 1000), playing: state.playing && state.queue.length > 0,
    volume: state.volume, muted: state.muted, shuffle: state.shuffle, repeat: state.repeat,
    playbackRate: inRoom() ? 1 : useSettings.getState().playbackSpeed,
    autoplayCount: Math.max(0, Math.min(state.autoplayCount, state.queue.length - state.index - 1)),
    unshuffled: state.unshuffled, playingFrom: state.playingFrom,
  };
}

function waitForAudio(): Promise<void> {
  if (usePlayer.getState().error) return Promise.reject(new Error("PLAYBACK_AUDIO_FAILED"));
  if (!usePlayer.getState().buffering) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error("PLAYBACK_AUDIO_TIMEOUT")); }, 8000);
    const off = usePlayer.subscribe((state) => {
      if (!state.error && state.buffering) return;
      clearTimeout(timer);
      off();
      if (state.error) reject(new Error("PLAYBACK_AUDIO_FAILED"));
      else if (!playbackAudioAllowed()) reject(new Error("PLAYBACK_LEASE_EXPIRED"));
      else resolve();
    });
  });
}

async function applyState(_state: PlaybackState, audible: boolean, desired: PlaybackSnapshot, forceSeek = false): Promise<void | false> {
  if (inRoom()) {
    setPlaybackAudioAllowed(audible);
    if (!audible) await silenceAudio();
    return false;
  }
  const wasAudible = playbackAudioAllowed();
  setPlaybackAudioAllowed(audible);
  const current = usePlayer.getState();
  if (audible && !wasAudible && current.playing) withPlaybackInternal(() => usePlayer.setState({ playing: false }));
  const sameTrack = current.queue[current.index]?.id === desired.queue[desired.index]?.id && current.index === desired.index;
  const followAudioClock = wasAudible && audible && sameTrack && current.playing && desired.playing && !forceSeek;
  withPlaybackInternal(() => usePlayer.setState({
    queue: desired.queue, index: desired.index, playing: desired.playing,
    position: followAudioClock ? current.position : desired.positionMs / 1000,
    volume: desired.volume, muted: desired.muted, shuffle: desired.shuffle, repeat: desired.repeat,
    autoplayCount: desired.autoplayCount ?? 0, unshuffled: desired.unshuffled ?? null, playingFrom: desired.playingFrom ?? null,
    awaitingAutoplay: false, error: null, blendInto: null,
    buffering: audible ? current.buffering : false,
    duration: desired.queue[desired.index]?.duration ?? 0,
    seekNonce: current.seekNonce + (!sameTrack || forceSeek || (!followAudioClock && Math.abs(current.position * 1000 - desired.positionMs) > 1200) ? 1 : 0),
  }));
  if (audible) {
    if (useSettings.getState().playbackSpeed !== desired.playbackRate) useSettings.setState({ playbackSpeed: desired.playbackRate });
    await syncPlaybackAudio(desired.queue[desired.index] ?? null, desired.playing);
    if (desired.playing) await waitForAudio();
  }
}

function adapter(): PlaybackAudioAdapter {
  return {
    snapshot, applyState,
    silence: async () => { setPlaybackAudioAllowed(false); await silenceAudio(); },
    publishSnapshot: snapshot,
  };
}

function showError(error: unknown): void {
  console.warn("[GAAN] playback control failed:", error);
  const ui = useUI.getState();
  const message = playbackError(error).replace(/^PLAYBACK_/, "").replaceAll("_", " ");
  if (!ui.toasts.some((toast) => toast.kind === "error" && toast.message === message)) ui.toast(message, "error");
}

function applyIntent(intent: PlaybackIntent): void {
  const player = usePlayer.getState();
  withPlaybackInternal(() => {
    switch (intent.type) {
      case "play_queue": player.playQueue(intent.queue, intent.index, intent.playingFrom ?? undefined); break;
      case "play_track": player.playTrack(intent.track); break;
      case "play": case "resume": player.setPlaying(true); break;
      case "pause": player.setPlaying(false); break;
      case "next": player.next(true); break;
      case "previous": player.prev(); break;
      case "seek": player.seek(intent.positionMs / 1000); break;
      case "volume": player.setVolume(intent.value); break;
      case "volume_up": player.setVolume(player.volume + (intent.step ?? 0.05)); break;
      case "volume_down": player.setVolume(player.volume - (intent.step ?? 0.05)); break;
      case "mute": usePlayer.setState({ muted: intent.value }); break;
      case "shuffle": if (player.shuffle !== intent.value) player.toggleShuffle(); break;
      case "repeat": usePlayer.setState({ repeat: intent.value }); break;
      case "queue_add": player.addToQueue(intent.tracks, intent.next); break;
      case "queue_move": player.moveUpcoming(intent.from, intent.to); break;
      case "queue_remove": player.removeAt(intent.index); break;
      case "queue_clear": player.clearUpcoming(); break;
    }
  });
}

async function send(intent: PlaybackIntent): Promise<void> {
  const activeService = service;
  if (!activeService || inRoom()) return;
  const playback = activeService.getState();
  if (playback.phase !== "connected") throw new Error(playback.error ?? "PLAYBACK_CONNECTION_FAILED");
  const localFile = intent.type === "play_track" ? intent.track.id.startsWith("local:") :
    intent.type === "play_queue" && intent.queue[intent.index]?.id.startsWith("local:");
  if (!playback.state?.activeDeviceId || localFile) {
    setPlaybackAudioAllowed(false);
    applyIntent(intent);
    await activeService.claim();
    return;
  }
  const values: Record<string, unknown> = {};
  if (intent.type === "seek") values.positionMs = intent.positionMs;
  if (intent.type === "volume" || intent.type === "mute" || intent.type === "shuffle" || intent.type === "repeat") values.value = intent.value;
  if ((intent.type === "volume_up" || intent.type === "volume_down") && intent.step !== undefined) values.step = intent.step;
  if (intent.type === "play_track") values.track = wireTrack(intent.track);
  if (intent.type === "play_queue") Object.assign(values, { queue: intent.queue.map(wireTrack), index: intent.index, playingFrom: intent.playingFrom ?? null });
  if (intent.type === "queue_add") Object.assign(values, { tracks: intent.tracks.map(wireTrack), next: intent.next });
  if (intent.type === "queue_move") Object.assign(values, { from: intent.from, to: intent.to });
  if (intent.type === "queue_remove") values.index = intent.index;
  if (intent.type === "queue_move" || intent.type === "queue_remove" || intent.type === "queue_clear") values.expectedSeq = playback.state.seq;
  await activeService.command(intent.type, values);
}

function drainVolumes(): void {
  if (volumeDrainQueued || !pendingVolume) return;
  volumeDrainQueued = true;
  const run = generation;
  intentTask = intentTask.then(async () => {
    while (run === generation && pendingVolume) {
      const latest = pendingVolume;
      pendingVolume = null;
      await send(latest);
    }
  }).catch(showError).finally(() => {
    volumeDrainQueued = false;
    if (run === generation && pendingVolume) drainVolumes();
  });
}

function enqueueIntent(intent: PlaybackIntent): void {
  if (intent.type === "volume") {
    withPlaybackInternal(() => usePlayer.getState().setVolume(intent.value));
    pendingVolume = intent;
    drainVolumes();
    return;
  }
  const run = generation;
  intentTask = intentTask.then(async () => {
    if (run !== generation) return;
    if (pendingVolume) {
      const latest = pendingVolume;
      pendingVolume = null;
      await send(latest);
    }
    await send(intent);
  }).catch(showError);
}

export function installPlayerRouting(): void {
  if (routingInstalled) return;
  routingInstalled = true;
  const player = usePlayer.getState();
  const route = routePlaybackIntent;
  usePlayer.setState({
    playQueue: (queue, index = 0, from) => { if (!route({ type: "play_queue", queue, index, playingFrom: from })) player.playQueue(queue, index, from); },
    playTrack: (track) => { if (!route({ type: "play_track", track })) player.playTrack(track); },
    jumpTo: (index) => { const p = usePlayer.getState(); if (!route({ type: "play_queue", queue: p.queue, index, playingFrom: p.playingFrom })) player.jumpTo(index); },
    next: (manual) => { if ((manual === false && service?.getState().hasLease) || !route({ type: "next" })) player.next(manual); },
    prev: () => { if (!route({ type: "previous" })) player.prev(); },
    toggle: () => { if (!route({ type: usePlayer.getState().playing ? "pause" : "play" })) player.toggle(); },
    setPlaying: (playing) => { if (!route({ type: playing ? "play" : "pause" })) player.setPlaying(playing); },
    seek: (position) => { if (!route({ type: "seek", positionMs: Math.round(position * 1000) })) player.seek(position); },
    setVolume: (value) => { if (!route({ type: "volume", value })) player.setVolume(value); },
    toggleMute: () => { if (!route({ type: "mute", value: !usePlayer.getState().muted })) player.toggleMute(); },
    toggleShuffle: () => { if (!route({ type: "shuffle", value: !usePlayer.getState().shuffle })) player.toggleShuffle(); },
    cycleRepeat: () => { const repeat = usePlayer.getState().repeat; if (!route({ type: "repeat", value: repeat === "off" ? "all" : repeat === "all" ? "one" : "off" })) player.cycleRepeat(); },
    addToQueue: (tracks, next = false) => { if (route({ type: "queue_add", tracks: Array.isArray(tracks) ? tracks : [tracks], next })) return 0; return player.addToQueue(tracks, next); },
    moveUpcoming: (from, to) => { if (!route({ type: "queue_move", from, to, expectedSeq: usePlayback.getState().state?.seq ?? 0 })) player.moveUpcoming(from, to); },
    removeAt: (index) => { if (!route({ type: "queue_remove", index, expectedSeq: usePlayback.getState().state?.seq ?? 0 })) player.removeAt(index); },
    clearUpcoming: () => { if (!route({ type: "queue_clear", expectedSeq: usePlayback.getState().state?.seq ?? 0 })) player.clearUpcoming(); },
  });
  usePlayer.subscribe((state, previous) => {
    if (isPlaybackInternal() || !service?.getState().hasLease || inRoom() ||
        (state.queue === previous.queue && state.index === previous.index && state.playing === previous.playing && state.seekNonce === previous.seekNonce &&
         state.volume === previous.volume && state.muted === previous.muted && state.error === previous.error)) return;
    if (publishTimer) clearTimeout(publishTimer);
    const activeService = service;
    publishTimer = setTimeout(() => {
      publishTimer = null;
      if (service === activeService && activeService.getState().hasLease) void activeService.publish().catch(showError);
    }, 250);
  });
}

export function getPlaybackService(): PlaybackSyncService | null { return service; }

function route(intent: PlaybackIntent): boolean {
  if (!service || inRoom() || usePlayback.getState().phase !== "connected") return false;
  enqueueIntent(intent);
  return true;
}

export function claimPlayback(): Promise<void> {
  if (!service) return Promise.reject(new Error("PLAYBACK_DEVICE_REQUIRED"));
  return service.claim().then(() => undefined);
}

export function transferPlayback(deviceId: string): Promise<void> {
  if (!service) return Promise.reject(new Error("PLAYBACK_DEVICE_REQUIRED"));
  return service.transfer(deviceId).then(() => undefined);
}

export function renamePlaybackDevice(name: string): Promise<void> {
  const deviceId = service?.getState().deviceId;
  if (!service || !deviceId) return Promise.reject(new Error("PLAYBACK_DEVICE_REQUIRED"));
  return service.request("rename", { deviceId, name }).then(() => undefined);
}

export function removeOtherPlaybackDevices(): Promise<void> {
  if (!service) return Promise.reject(new Error("PLAYBACK_DEVICE_REQUIRED"));
  return service.request("remove_others").then(() => undefined);
}

export function startPlaybackSync(): Promise<void> {
  if (startTask) return startTask;
  const run = ++generation;
  const bridge = requireBridge();
  const next = new PlaybackSyncService({ request: bridge.playbackRequest, onEvent: bridge.onPlaybackEvent }, adapter());
  next.onReceipt((receipt) => { for (const listener of receiptListeners) listener(receipt); });
  const previous = service;
  service = next;
  next.subscribe((state: PlaybackLocalState) => { if (service === next) usePlayback.setState(state); });
  setPlaybackIntentHandler(enqueueIntent);
  startTask = (previous ? previous.stop() : Promise.resolve()).then(() => bridge.playbackIdentity()).then((identity) => {
    if (run !== generation) return;
    const deviceName = bridge.platform === "win32" ? "Windows PC" : bridge.platform === "darwin" ? "Mac" :
      bridge.platform === "linux" ? "Linux PC" : "Desktop";
    return next.start(identity.deviceId, identity.instanceId, deviceName, bridge.platform, bridge.versions.app);
  }).catch((error) => {
    if (run === generation) {
      setPlaybackAudioAllowed(false);
      usePlayback.setState({ phase: "error", error: playbackError(error), hasLease: false });
    }
    throw error;
  }).finally(() => { if (run === generation) startTask = null; });
  return startTask;
}

export async function stopPlaybackSync(allowGuest = false): Promise<void> {
  generation += 1;
  startTask = null;
  intentTask = Promise.resolve();
  pendingVolume = null;
  volumeDrainQueued = false;
  setPlaybackIntentHandler(null);
  if (publishTimer) clearTimeout(publishTimer);
  const previous = service;
  service = null;
  setPlaybackAudioAllowed(false);
  let stopError: unknown;
  try { await previous?.stop(); } catch (error) { stopError = error; }
  setPlaybackAudioAllowed(stopError ? false : allowGuest);
  usePlayback.setState({
    phase: stopError ? "error" : "signed-out", deviceId: null, instanceId: null, devices: [], state: null,
    hasLease: false, error: stopError ? playbackError(stopError) : null,
  });
  if (stopError) showError(stopError);
}

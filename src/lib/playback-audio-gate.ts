let allowed = true;

/** Renderer-only fence used by the account coordinator before every audio start. */
export function playbackAudioAllowed(): boolean { return allowed; }
export function setPlaybackAudioAllowed(value: boolean): void { allowed = value; }

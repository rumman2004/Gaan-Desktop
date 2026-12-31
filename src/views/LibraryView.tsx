/**
 * Your Library: a wall of everything you keep; then your collections (Liked Songs, Downloads, Local
 * Music, pinned first), your folders and the playlists not filed in one, each a stack of its covers
 * that opens, plays and carries its own options. A playlist or album dropped on a folder is filed or
 * imported into it; a song dropped on a playlist is added. Liked Songs and Downloads are pages of their
 * own, and the library's old routes for them (?liked, ?downloaded) open those pages.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Download, Folder, FolderOpen, Heart, Library, ListMusic, Pin, PinOff, Grid2X2, List, UserRound } from "lucide-react";
import { CollectionHero } from "../components/CollectionHero";
import { SpotifyIcon } from "../components/SpotifyIcon";
import { CoverStack } from "../components/CoverStack";
import { CreateMenu } from "../components/CreateMenu";
import { PlaylistStack, coversOf } from "../components/PlaylistStack";
import { EmptyState } from "../components/primitives";
import { dropOnFolder, folderMenuItems } from "../lib/collection";
import { dragHasAlbum, dragHasPlaylist } from "../lib/dnd";
import { plural } from "../lib/format";
import { localToTrack } from "../lib/localTrack";
import { isPinned, useLibrary, type LibraryFolder, type PinnedSingleKey, type Playlist } from "../stores/library";
import { usePlayer } from "../stores/player";
import { useUI } from "../stores/ui";
import { useSpotify } from "../lib/spotify";
import type { LocalTrack } from "../../electron/local-library";
import type { Track } from "../types";
import { LikedView } from "./LikedView";
import { DownloadsView } from "./DownloadsView";
import { DOWNLOADS_COVER, HISTORY_COVER, LIKED_COVER, LOCAL_COVER } from "../lib/libraryCovers";

type LibTab = "playlists" | "liked" | "downloaded";

function tabFromParam(param: string | undefined): LibTab {
  if (param === "liked") return "liked";
  if (param === "downloaded") return "downloaded";
  return "playlists";
}

/** A folder as a stack of its playlists' covers; a playlist or album dropped on it goes in. */
function FolderStack({ folder, playlists }: { folder: LibraryFolder; playlists: Playlist[] }) {
  const navigate = useUI((s) => s.navigate);
  const [dropping, setDropping] = useState(false);
  // A drag that ends anywhere lets go of the highlight.
  useEffect(() => {
    const off = (): void => setDropping(false);
    window.addEventListener("dragend", off);
    window.addEventListener("drop", off);
    return () => {
      window.removeEventListener("dragend", off);
      window.removeEventListener("drop", off);
    };
  }, []);
  const tracks = playlists.flatMap((p) => p.tracks);
  const menu = (x: number, y: number): void => useUI.getState().openContextMenu(x, y, folderMenuItems(folder));
  return (
    <CoverStack
      covers={playlists.flatMap(coversOf)}
      title={folder.name}
      subtitle={`Folder · ${plural(playlists.length, "playlist", "playlists")}`}
      fallback={Folder}
      lit={dropping}
      onOpen={() => navigate({ name: "folder", param: folder.id })}
      onPlay={tracks.length ? () => usePlayer.getState().playQueue(tracks, 0, folder.id) : undefined}
      onMenu={menu}
      rootProps={{
        onDragOver: (e) => {
          if (!dragHasPlaylist(e) && !dragHasAlbum(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          setDropping(true);
        },
        onDragLeave: (e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        },
        onDrop: (e) => {
          setDropping(false);
          dropOnFolder(e, folder);
        },
        onContextMenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          menu(e.clientX, e.clientY);
        },
      }}
    />
  );
}

function Shelf({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="mt-11 first-of-type:mt-8">
      <h2 className="section-title text-[19px] mb-4">{label}</h2>
      {children}
    </section>
  );
}

export function LibraryView() {
  const view = useUI((s) => s.view);
  const navigate = useUI((s) => s.navigate);
  const liked = useLibrary((s) => s.liked);
  const history = useLibrary((s) => s.history);
  const playlists = useLibrary((s) => s.playlists);
  const folders = useLibrary((s) => s.folders);
  const downloads = useLibrary((s) => s.downloads);
  const pinnedSingles = useLibrary((s) => s.pinnedSingles);
  const followedArtists = useLibrary((s) => s.followedArtists);
  const spotifyConnected = useSpotify((s) => s.status.connected);
  const [tab, setTab] = useState<LibTab>(() => tabFromParam(useUI.getState().view.param));
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  /** your local files, for Local Music's stack (and the wall) */
  const [local, setLocal] = useState<LocalTrack[]>([]);

  // The left panel deep-links here (Liked Songs → ?liked); follow the route while this stays mounted.
  useEffect(() => {
    setTab(tabFromParam(view.param));
  }, [view.name, view.param]);
  useEffect(() => {
    let live = true;
    void window.GAAN
      ?.localLibrary?.()
      .then((lib) => {
        if (live && lib) setLocal((lib as { tracks: LocalTrack[] }).tracks ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (tab === "liked") return <LikedView />;
  if (tab === "downloaded") return <DownloadsView />;

  const saved: Track[] = Object.values(downloads)
    .filter((d) => d.status === "done")
    .map((d) => d.track);
  const unfiled = playlists.filter((p) => !p.folderId);
  const pinnedFirst = [...unfiled.filter((p) => p.pinned), ...unfiled.filter((p) => !p.pinned)];
  const play = (tracks: Track[], from: string) => (): void => usePlayer.getState().playQueue(tracks, 0, from);

  /** A collection's options: pin it to the top of the left panel, or unpin it. */
  const pinMenu =
    (key: PinnedSingleKey) =>
    (x: number, y: number): void => {
      const pinned = isPinned(useLibrary.getState().pinnedSingles, key);
      useUI.getState().openContextMenu(x, y, [
        { label: pinned ? "Unpin" : "Pin to top", icon: pinned ? PinOff : Pin, action: () => useLibrary.getState().togglePinSingle(key) },
      ]);
    };
  const collection = (key: PinnedSingleKey, stack: Omit<Parameters<typeof CoverStack>[0], "onMenu" | "rootProps">) => ({
    key,
    node: (
      <CoverStack
        key={key}
        {...stack}
        subtitle={`${isPinned(pinnedSingles, key) ? "Pinned · " : ""}${stack.subtitle}`}
        onMenu={pinMenu(key)}
        rootProps={{
          onContextMenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            pinMenu(key)(e.clientX, e.clientY);
          },
        }}
      />
    ),
  });
  const collections = [
    collection("liked", {
      // Each collection's own sleeve in front, its songs fanned behind.
      covers: [LIKED_COVER, ...liked.map((t) => t.thumb)],
      title: "Liked Songs",
      subtitle: plural(liked.length, "song", "songs"),
      fallback: Heart,
      onOpen: () => navigate({ name: "library", param: "liked" }),
      onPlay: liked.length ? play(liked, "__liked__") : undefined,
    }),
    collection("downloads", {
      covers: [DOWNLOADS_COVER, ...saved.map((t) => t.thumb)],
      title: "Downloads",
      subtitle: plural(saved.length, "song", "songs"),
      fallback: Download,
      onOpen: () => navigate({ name: "downloads" }),
      onPlay: saved.length ? play(saved, "__downloads__") : undefined,
    }),
    collection("local", {
      covers: [LOCAL_COVER, ...local.map((t) => t.art)],
      title: "Local Music",
      subtitle: local.length ? plural(local.length, "song", "songs") : "On this device",
      fallback: FolderOpen,
      onOpen: () => navigate({ name: "local" }),
      onPlay: local.length ? () => usePlayer.getState().playQueue(local.map(localToTrack), 0, "__local__") : undefined,
    }),
  ].sort((a, b) => Number(isPinned(pinnedSingles, b.key)) - Number(isPinned(pinnedSingles, a.key)));

  return (
    <div className="pb-16">
      <CollectionHero
        icon={Library}
        kind="Everything you keep"
        title="Your Library"
        covers={[...[...liked, ...playlists.flatMap((p) => p.tracks), ...saved].map((t) => t.thumb), ...local.map((t) => t.art)]}
        facts={[
          plural(playlists.length, "playlist", "playlists"),
          plural(folders.length, "folder", "folders"),
          plural(liked.length, "liked song", "liked songs"),
          saved.length ? plural(saved.length, "download", "downloads") : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <CreateMenu variant="pill" />
      </CollectionHero>

      <Shelf label="Liked list">
        <div className="stack-grid">{collections.filter((c) => c.key === "liked").map((c) => c.node)}</div>
      </Shelf>

      <Shelf label="Listening history">
        <button
          type="button"
          onClick={() => navigate({ name: "history" })}
          className="flex w-full max-w-[420px] items-center gap-3 rounded-2xl border border-ink-hi/10 bg-panel p-3 text-left hover:bg-ink-hi/[0.05]"
        >
          <img src={HISTORY_COVER} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-bold text-ink-hi">History</span>
            <span className="block truncate text-[12px] text-ink-dim">
              {history.length
                ? `${plural(history.length, "song", "songs")} · Synced across devices`
                : "Songs you play on any device"}
            </span>
          </span>
        </button>
      </Shelf>

      <Shelf label="Spotify list">
        <button type="button" onClick={() => navigate({ name: "spotify" })} className="flex w-full max-w-[420px] items-center gap-3 rounded-2xl border border-ink-hi/10 bg-panel p-3 text-left hover:bg-ink-hi/[0.05]">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#0c120e]"><SpotifyIcon className="h-7 w-7" /></span>
          <span className="min-w-0"><span className="block truncate text-[15px] font-bold text-ink-hi">Spotify</span><span className="block truncate text-[12px] text-ink-dim">{spotifyConnected ? "Your Spotify playlists and liked songs" : "Connect Spotify to browse your playlists"}</span></span>
        </button>
      </Shelf>

      {folders.length > 0 && (
        <Shelf label="Folders">
          <div className="stack-grid">
            {folders.map((f) => (
              <FolderStack key={f.id} folder={f} playlists={playlists.filter((p) => p.folderId === f.id)} />
            ))}
          </div>
        </Shelf>
      )}

      <Shelf label="Playlists">
        <div className="mb-3 flex justify-end gap-1" role="group" aria-label="Playlist layout">
          {(["grid", "list"] as const).map((mode) => {
            const Icon = mode === "grid" ? Grid2X2 : List;
            return <button key={mode} type="button" aria-label={`${mode} view`} aria-pressed={layout === mode} onClick={() => setLayout(mode)} className={`rounded-lg p-2 ${layout === mode ? "bg-ink-hi/10 text-ink-hi" : "text-ink-dim hover:text-ink-hi"}`}><Icon size={18} /></button>;
          })}
        </div>
        {pinnedFirst.length ? (
          <div className={layout === "grid" ? "stack-grid" : "flex flex-col gap-2"}>
            {pinnedFirst.map((p) => (
              <PlaylistStack key={p.id} playlist={p} />
            ))}
          </div>
        ) : folders.length ? (
          <p className="text-[14px] text-ink-dim">All your playlists are in folders.</p>
        ) : (
          <EmptyState
            icon={ListMusic}
            title="No playlists yet"
            body='Use Create above to make a playlist or a folder, or right-click any song and choose "New playlist" to start one from a song you like.'
          />
        )}
      </Shelf>

      {followedArtists.length > 0 && <Shelf label="Artists">
        <div className="stack-grid">{followedArtists.map((artist) => <CoverStack key={artist.id} covers={[artist.thumb]} title={artist.name} subtitle="Followed artist" fallback={UserRound} onOpen={() => navigate({ name: "artist", param: artist.id })} />)}</div>
      </Shelf>}

      <Shelf label="On this device">
        <div className="stack-grid">{collections.filter((c) => c.key !== "liked").map((c) => c.node)}</div>
      </Shelf>
    </div>
  );
}

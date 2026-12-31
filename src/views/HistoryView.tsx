/**
 * Listening History: every genuinely played song across Desktop, Android, and iOS,
 * synced in real time via `useLibrary.history` and `useSyncRevision`.
 */
import { History, Play, Search, Shuffle, Trash2 } from "lucide-react";
import { CollectionHero, HERO_PLAY } from "../components/CollectionHero";
import { HERO_ROUND } from "../components/PlaylistHero";
import { PlaylistFilterBar } from "../components/PlaylistFilterBar";
import { TrackList } from "../components/TrackList";
import { Btn, EmptyState } from "../components/primitives";
import { collectionFacts } from "../lib/collection";
import { useSyncRevision } from "../lib/syncRestore";
import { confirmClearHistory, historyMenuItems } from "../lib/trackActions";
import { usePlaylistFilter } from "../lib/usePlaylistFilter";
import { useLibrary } from "../stores/library";
import { usePlayer } from "../stores/player";
import { useUI } from "../stores/ui";

export function HistoryView() {
  const history = useLibrary((s) => s.history);
  // Subscribe to cloud-restore bumps so cross-device history updates repaint immediately.
  useSyncRevision((s) => s.libraryRevision);
  const navigate = useUI((s) => s.navigate);
  const facts = collectionFacts(history);

  const filter = usePlaylistFilter(history, { allowCustom: false, defaultSort: "recent" });
  const displayTracks = filter.filteredTracks;

  const play = (shuffle: boolean): void => {
    if (!displayTracks.length) return;
    if (shuffle) usePlayer.setState({ shuffle: true });
    usePlayer.getState().playQueue(
      displayTracks,
      shuffle ? Math.floor(Math.random() * displayTracks.length) : 0,
      "__history__"
    );
  };

  return (
    <div className="pb-16">
      <CollectionHero
        icon={History}
        kind="Listening history"
        title="History"
        covers={history.map((t) => t.thumb)}
        facts={
          <>
            {[facts.songs, facts.length].filter(Boolean).join(" · ")}
            {facts.topArtist && (
              <>
                {" · Most played here: "}
                <span className="font-semibold text-white">{facts.topArtist.name}</span>
              </>
            )}
          </>
        }
      >
        <button
          type="button"
          className={HERO_PLAY}
          aria-label="Play History"
          disabled={!displayTracks.length}
          onClick={() => play(false)}
        >
          <Play className="w-5 h-5 fill-current" />
          Play
        </button>
        <button
          type="button"
          className={HERO_ROUND}
          aria-label="Shuffle History"
          title="Shuffle"
          disabled={!displayTracks.length}
          onClick={() => play(true)}
        >
          <Shuffle className="w-5 h-5" />
        </button>
        {history.length > 0 && (
          <button
            type="button"
            className={HERO_ROUND}
            aria-label="Clear history"
            title="Clear history"
            onClick={confirmClearHistory}
          >
            <Trash2 className="w-5 h-5" />
          </button>
        )}
      </CollectionHero>

      <div className="mt-4">
        {history.length > 0 && (
          <PlaylistFilterBar
            searchQuery={filter.searchQuery}
            onSearchChange={filter.setSearchQuery}
            activeChip={filter.activeChip}
            onChipChange={filter.setActiveChip}
            sortOption={filter.sortOption}
            onSortChange={filter.setSortOption}
            totalCount={filter.totalCount}
            filteredCount={filter.filteredCount}
            hasLocal={filter.hasLocal}
            hasDownloads={filter.hasDownloads}
            hasLiked={filter.hasLiked}
            allowCustom={false}
            defaultSort={filter.defaultSort}
          />
        )}

        {history.length === 0 ? (
          <EmptyState
            icon={History}
            title="Nothing played yet"
            body="Songs you play on Desktop, Android, or iOS will appear here in real time."
            action={
              <Btn variant="white" onClick={() => navigate({ name: "home" })}>
                Explore music
              </Btn>
            }
          />
        ) : displayTracks.length === 0 ? (
          <EmptyState
            icon={Search}
            title={`No played songs match “${filter.searchQuery || filter.activeChip}”`}
            body="Try checking the spelling or clearing the filter to see all your played songs."
            action={
              <button
                onClick={filter.resetFilters}
                className="h-9 px-4 rounded-full bg-ink-hi/[0.08] hover:bg-ink-hi/[0.14] text-[13px] font-semibold text-ink-hi transition-colors"
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <TrackList tracks={displayTracks} from="__history__" showAlbum menuFor={historyMenuItems} />
        )}
      </div>
    </div>
  );
}

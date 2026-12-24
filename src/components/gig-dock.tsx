'use client';

import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  House,
  ListMusic,
  Maximize2,
  Minimize2,
  Pin,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from '@/lib/motion';
import { artistLabel, bpmLabel } from '@/lib/format';
import type { Setlist } from '@/lib/model';
import { resolveSetlistEntry, type SongView } from '@/lib/setlists';
import { useWorkspace } from './workspace';
import { SongArt } from './song-art';
import { PillSheet } from './ui';
import {
  PillAnchorButton,
  PillAnchorLink,
  PillCell,
  PillChoiceStrip,
  PillDock,
  PillIconCell,
} from './pill-dock';

export function GigDock({
  setlist,
  currentEntryId,
  exitHref,
  view,
  pinnedView,
  available,
  previous = false,
  next = false,
  nextTitle,
  showUpNext = true,
  onView,
  onPinView,
  save,
  onPrevious,
  onNext,
  onJump,
  focused,
  onFocus,
  sizeControl,
  shelf,
  shelfHidden = false,
}: {
  setlist?: Setlist;
  currentEntryId?: string;
  exitHref: string;
  view: SongView;
  pinnedView?: SongView;
  available: Record<SongView, boolean>;
  previous?: boolean;
  next?: boolean;
  nextTitle?: string;
  showUpNext?: boolean;
  onView: (view: SongView) => void;
  onPinView?: (view: SongView | undefined) => void;
  /** Keeping a shared chart, which is what its dock is mostly for. */
  save?: ReactNode;
  onPrevious?: () => void;
  onNext?: () => void;
  onJump?: (entryId: string) => void;
  focused: boolean;
  onFocus: () => void;
  sizeControl?: ReactNode;
  shelf?: ReactNode;
  shelfHidden?: boolean;
}) {
  const { library } = useWorkspace();
  const [panel, setPanel] = useState<'idle' | 'view'>('idle');
  const [jumpOpen, setJumpOpen] = useState(false);
  const [selection, setSelection] = useState({ source: view, value: view });
  if (selection.source !== view) setSelection({ source: view, value: view });
  const selectedView = selection.value;
  // The dock outlives each song: a pedal can change it with the view panel open.
  const [panelEntry, setPanelEntry] = useState(currentEntryId);
  if (panelEntry !== currentEntryId) {
    setPanelEntry(currentEntryId);
    setPanel('idle');
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canSwitch = available.chart && available.lyrics;
  const isSetlist = Boolean(setlist);

  function cancelTimer() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function choose(nextView: SongView) {
    if (!available[nextView]) return;
    cancelTimer();
    setSelection({ source: view, value: nextView });
    onView(nextView);
    if (prefersReducedMotion()) setPanel('idle');
    else timer.current = setTimeout(() => setPanel('idle'), nextView === view ? 70 : 150);
  }

  const viewOptions = [
    { value: 'chart' as const, label: 'Chart', disabled: !available.chart },
    { value: 'lyrics' as const, label: 'Lyrics', disabled: !available.lyrics },
  ];

  return (
    <>
      <PillDock
        className="gig-pill-dock gig-dock"
        focused={focused}
        compact={!isSetlist && focused}
        shelf={shelf}
        shelfHidden={shelfHidden}
        activePanel={panel}
        onClosePanel={() => {
          cancelTimer();
          setPanel('idle');
        }}
        backLabel={isSetlist ? 'Return to song navigation' : 'Close view switcher'}
        anchor={
          isSetlist ? (
            <PillAnchorButton label="Previous song" disabled={!previous} onClick={onPrevious}>
              <ChevronLeft size={20} aria-hidden="true" />
            </PillAnchorButton>
          ) : (
            <PillAnchorLink href={exitHref} label={save ? 'Home' : 'Exit gig mode'}>
              {save ? (
                <House size={18} aria-hidden="true" />
              ) : (
                <ChevronLeft size={20} aria-hidden="true" />
              )}
            </PillAnchorLink>
          )
        }
        idle={
          <>
            {isSetlist && (
              <button
                type="button"
                className="pill-cell pill-flex pill-vdiv pill-gig-next"
                disabled={!next}
                onClick={onNext}
              >
                <span className="pill-gig-next-copy">
                  {next && <span className="sr-only">Next song: </span>}
                  <small>{next ? 'Up next' : 'End of set:'} </small>
                  <strong>
                    <span>{next ? (showUpNext ? nextTitle : 'Next song') : 'Last song'}</span>
                  </strong>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
            {setlist && !focused && setlist.entries.length > 1 && (
              <PillIconCell
                label={`Running order (${setlist.entries.length} songs)`}
                divided
                tight
                aria-haspopup="dialog"
                aria-expanded={jumpOpen}
                onClick={() => {
                  cancelTimer();
                  setPanel('idle');
                  setJumpOpen(true);
                }}
              >
                <ListMusic size={17} aria-hidden="true" />
              </PillIconCell>
            )}
            {save && focused && sizeControl && (
              <div className="pill-focus-size pill-vdiv">{sizeControl}</div>
            )}
            {save && (
              <PillIconCell
                label={focused ? 'Exit focus view' : 'Focus view'}
                data-focus-toggle
                divided
                tight
                aria-pressed={focused}
                onClick={() => {
                  cancelTimer();
                  setPanel('idle');
                  onFocus();
                }}
              >
                {focused ? (
                  <Minimize2 size={17} aria-hidden="true" />
                ) : (
                  <Maximize2 size={17} aria-hidden="true" />
                )}
              </PillIconCell>
            )}
            {(!save || canSwitch) && (
              <PillCell
                kicker="View"
                kickerBadge={
                  pinnedView ? (
                    <Pin size={10} className="pill-pin-mark" aria-hidden="true" />
                  ) : undefined
                }
                value={selectedView === 'chart' ? 'Chart' : 'Lyrics'}
                icon={<ArrowLeftRight size={13} aria-hidden="true" />}
                flex={!isSetlist && (!save || focused)}
                divided={!save}
                className="pill-gig-view"
                srHint={
                  canSwitch
                    ? pinnedView
                      ? `— ${pinnedView === 'lyrics' ? 'Lyrics' : 'Chart'} pinned — Change view`
                      : '— Change view'
                    : `— ${available.chart ? 'Lyrics' : 'Chart'} unavailable for this song`
                }
                aria-expanded={panel === 'view'}
                disabled={!canSwitch}
                onClick={() => {
                  cancelTimer();
                  setPanel('view');
                }}
              />
            )}
            {!save && focused && sizeControl && (
              <div className="pill-focus-size pill-vdiv">{sizeControl}</div>
            )}
            {!save && (
              <PillIconCell
                label={focused ? 'Exit focus view' : 'Focus view'}
                data-focus-toggle
                divided={false}
                tight
                aria-pressed={focused}
                onClick={() => {
                  cancelTimer();
                  setPanel('idle');
                  onFocus();
                }}
              >
                {focused ? (
                  <Minimize2 size={17} aria-hidden="true" />
                ) : (
                  <Maximize2 size={17} aria-hidden="true" />
                )}
              </PillIconCell>
            )}
            {save && !focused && (
              <>
                <span className="pill-spacer" aria-hidden="true" />
                {save}
              </>
            )}
          </>
        }
        panels={[
          {
            id: 'view',
            content: (
              <div className="pill-gig-view-panel">
                <PillChoiceStrip
                  ariaLabel="Song view"
                  value={selectedView}
                  options={viewOptions}
                  onSelect={choose}
                />
                {onPinView && (
                  <PillIconCell
                    label={
                      pinnedView === selectedView
                        ? isSetlist
                          ? `Unpin ${selectedView} for this setlist`
                          : `Unpin ${selectedView} for gig mode`
                        : isSetlist
                          ? `Pin ${selectedView} for this setlist`
                          : `Pin ${selectedView} for gig mode`
                    }
                    divided={false}
                    tight
                    active={pinnedView === selectedView}
                    aria-pressed={pinnedView === selectedView}
                    className="pill-gig-pin"
                    onClick={() => {
                      cancelTimer();
                      onPinView(pinnedView === selectedView ? undefined : selectedView);
                      if (prefersReducedMotion()) setPanel('idle');
                      else timer.current = setTimeout(() => setPanel('idle'), 150);
                    }}
                  >
                    <Pin size={15} aria-hidden="true" />
                  </PillIconCell>
                )}
              </div>
            ),
          },
        ]}
      />
      {setlist && jumpOpen && (
        <PillSheet
          title={setlist.name}
          subtitle={`Running order · ${setlist.entries.length} songs`}
          ariaLabel="Jump to song in setlist"
          onClose={() => setJumpOpen(false)}
          initialFocus="[aria-pressed='true']"
        >
          <div className="pill-sheet-list" role="group" aria-label="Running order">
            {setlist.entries.map((entry, index) => {
              const resolved = resolveSetlistEntry(library, entry);
              const isCurrent = entry.id === currentEntryId;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className="pill-sheet-item gig-jump-item"
                  aria-pressed={isCurrent}
                  disabled={!resolved}
                  onClick={() => {
                    setJumpOpen(false);
                    if (!isCurrent) onJump?.(entry.id);
                  }}
                >
                  <span className="gig-jump-pos" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  {resolved && <SongArt song={resolved.song} />}
                  <span className="surface-copy">
                    <strong>{resolved?.song.title ?? 'Missing song'}</strong>
                    {resolved && (
                      <small>
                        {artistLabel(resolved.song.artist)}
                        {resolved.chart.content.bpm ? ` · ${bpmLabel(resolved.chart.content)}` : ''}
                      </small>
                    )}
                  </span>
                  {isCurrent && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </PillSheet>
      )}
    </>
  );
}

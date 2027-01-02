'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import {
  Activity,
  AudioLines,
  AudioWaveform,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Disc3,
  Download,
  FileText,
  Headphones,
  Layers,
  ListChecks,
  Metronome,
  Music2,
  NotebookPen,
  Pencil,
  PinOff,
  Play,
  Printer,
  Redo2,
  RotateCcw,
  Rows3,
  ScanText,
  Search,
  Share,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { pluralize } from '@/lib/format';
import { setMainChart, type Chart } from '@/lib/model-core';
import { sheetLines } from '@/lib/sheet';
import { canStartAgain, type StartAgainChoice } from '@/lib/start-again';
import { useToast } from './toast';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton, PillIconCell, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { StartAgainSheet } from './start-again-sheet';
import { useWorkspace } from './workspace';
import { LyricSizeSlider } from './lyric-size-slider';
import { ListenSheet } from './listen-on';
import { usePreferences } from './preferences';
import { useDiscardGuard } from './discard-guard';
import { SongMeterSheet } from './song-meter-sheet';
import { LISTEN_PROVIDER_NAMES } from '@/lib/listen';

const icon = (Icon: LucideIcon) => <Icon size={15} aria-hidden="true" />;

/** Every action the menu can hold. A row's label and icon are the same wherever it sits. */
const ACTIONS = {
  check: ['Check sections', icon(ListChecks)],
  find: ['Find sections', icon(ScanText)],
  editLyrics: ['Edit lyrics', icon(FileText)],
  notes: ['Chart notes', icon(NotebookPen)],
  meter: ['Time signature', icon(Metronome)],
  share: ['Share', icon(Share)],
  export: ['Print / Export', icon(Printer)],
  confirmBars: ['Confirm estimated bars', icon(Check)],
  quickInput: ['Quick input', icon(TextCursorInput)],
  sheetMusic: ['Sheet music', icon(Music2)],
  findLyrics: ['Find lyrics', icon(Search)],
  lyricSize: ['Lyric text size', icon(Type)],
  unpin: ['Unpin all lyrics', icon(PinOff)],
  gig: ['Gig mode', icon(Play)],
  tempo: ['Tempo & preview', icon(AudioLines)],
  inspector: ['Timing inspector', icon(Activity)],
  reference: ['Reference audio & video', icon(AudioWaveform)],
  listen: ['Listen on…', icon(Headphones)],
  song: ['Song title & artist', icon(Pencil)],
  arrangements: ['Browse arrangements', icon(Layers)],
  makeMain: ['Make main arrangement', icon(Crown)],
  download: ['Download project', icon(Download)],
  delete: ['Delete arrangement', icon(Trash2)],
} satisfies Record<string, [string, ReactNode]>;

type ActionId = keyof typeof ACTIONS;
type ChartAction = {
  /** Trailing value on the row. */
  value?: ReactNode;
  label?: string;
  /** Makes the row a switch, which leaves the menu open. */
  checked?: boolean;
  onClick: () => void;
};
/** An action left out has nothing to act on, so its row is not shown. */
export type ChartActions = Partial<Record<ActionId, ChartAction>>;

type Submenu = 'sections' | 'song' | 'again';
type Page = 'main' | Submenu;
const SUBMENUS: Record<Submenu, [string, ReactNode]> = {
  sections: ['Sections and lyrics', icon(Rows3)],
  song: ['Song and audio', icon(Disc3)],
  again: ['Start again', icon(RotateCcw)],
};
/** Where Back leads. */
const PARENT: Record<Submenu, Page> = { sections: 'main', song: 'main', again: 'sections' };

/**
 * What each page holds, in groups. The first is for what matters most and has no quicker way in
 * from the chart itself. Anything the dock, its shelf or the title already opens sits a page down.
 */
const PAGES: Record<Exclude<Page, 'again'>, { actions: ActionId[]; submenus?: Submenu[] }[]> = {
  main: [
    { actions: ['check', 'find', 'editLyrics', 'notes', 'meter', 'share', 'export'] },
    { actions: [], submenus: ['sections', 'song'] },
  ],
  sections: [
    { actions: ['confirmBars', 'quickInput', 'sheetMusic', 'findLyrics', 'lyricSize', 'unpin'] },
    { actions: [], submenus: ['again'] },
  ],
  song: [
    {
      actions: [
        'gig',
        'tempo',
        'inspector',
        'reference',
        'listen',
        'song',
        'arrangements',
        'makeMain',
        'download',
      ],
    },
    { actions: ['delete'] },
  ],
};

function ChartActionRow({ id, action }: { id: ActionId; action: ChartAction }) {
  const [label, rowIcon] = ACTIONS[id];
  const isSwitch = action.checked !== undefined;
  return (
    <button
      type="button"
      role={isSwitch ? 'switch' : undefined}
      aria-checked={action.checked}
      className={`pill-sheet-item ${id === 'delete' ? 'destructive' : ''}`}
      onClick={action.onClick}
    >
      {rowIcon}
      <span>{action.label ?? label}</span>
      {action.value !== undefined && <span className="pill-sheet-item-value">{action.value}</span>}
      {isSwitch && (
        <span className="prefs-switch-track" aria-hidden="true">
          <span className="prefs-switch-thumb" />
        </span>
      )}
    </button>
  );
}

/**
 * The chart's More menu: the essentials first, then a submenu each for its sections and lyrics,
 * and for the song. Every page is a sheet of its own, so moving between them is the shared morph.
 */
export function ChartActionsSheet({
  open,
  onClose,
  chart,
  songTitle,
  onShare,
  onDownload,
  onDelete,
  onMeterChange,
  onLyricSizeChange,
  onUndo,
  onRedo,
  onStartAgain,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  chart: Chart;
  songTitle: string;
  onShare: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onMeterChange: (value: string) => void;
  onLyricSizeChange: (value: number) => void;
  /** Left out while there is nothing to undo, or redo. */
  onUndo?: () => void;
  onRedo?: () => void;
  onStartAgain: (choice: StartAgainChoice) => void;
  /** The actions the chart itself carries out. The menu adds those on the song and the file. */
  actions: ChartActions;
}) {
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { prefs } = usePreferences();
  const [listenOpen, setListenOpen] = useState(false);
  const charts = chartsForSong(library.charts, chart.songId);
  const song = library.songs.find((item) => item.id === chart.songId);
  const main = song ? mainChart(library.charts, song) : undefined;
  const chartName = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
  const [page, setPage] = useState<Page>('main');
  // Back lands on the row that led to the page it leaves, rather than on the first.
  const [cameFrom, setCameFrom] = useState<Submenu | null>(null);
  const [detail, setDetail] = useState<'meter' | 'lyrics' | 'song' | null>(null);
  const [draft, setDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [artistDraft, setArtistDraft] = useState('');
  const lyricsFormId = useId();
  const songFormId = useId();
  const detailSheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const songDirty =
    detail === 'song' &&
    (titleDraft.trim() !== (song?.title ?? songTitle) ||
      artistDraft.trim() !== (song?.artist ?? ''));
  const discard = useDiscardGuard({
    dirty: songDirty,
    sheet: detailSheetRef,
    what: 'Your changes to the song’s name have not been saved.',
  });

  function openPage(next: Submenu) {
    setCameFrom(null);
    setPage(next);
  }

  function goBack(from: Submenu) {
    setCameFrom(from);
    setPage(PARENT[from]);
  }

  function closeMenu() {
    setPage('main');
    setCameFrom(null);
    onClose();
  }

  const sectionCount = sheetLines(chart.content.sections).filter((row) => !row.cue).length;
  const contents =
    [
      canStartAgain(chart) && sectionCount > 0 && pluralize(sectionCount, 'section'),
      chart.source.lines.length > 0 && pluralize(chart.source.lines.length, 'line'),
    ]
      .filter(Boolean)
      .join(' · ') || 'None yet';

  function openDetail(value: 'meter' | 'lyrics' | 'song') {
    if (value === 'song') {
      setTitleDraft(song?.title ?? songTitle);
      setArtistDraft(song?.artist ?? '');
    } else if (value === 'lyrics') setDraft(String(chart.content.lyricSize ?? 18));
    setDetail(value);
  }

  function wrapClose(fn: () => void) {
    return () => {
      closeMenu();
      fn();
    };
  }

  const all: ChartActions = {
    ...actions,
    meter: { value: chart.content.meter || 'Not set', onClick: () => openDetail('meter') },
    lyricSize: {
      value: `${chart.content.lyricSize ?? 18}px`,
      onClick: () => openDetail('lyrics'),
    },
    share: { onClick: onShare },
    export: { onClick: () => router.push(`/charts/${chart.id}/export`) },
    listen: song && {
      value: LISTEN_PROVIDER_NAMES[prefs.listenProvider],
      onClick: () => setListenOpen(true),
    },
    song: { onClick: () => openDetail('song') },
    arrangements: {
      value: charts.length,
      onClick: () => router.push(songHubHref(chart.songId, chart.id)),
    },
    makeMain:
      charts.length > 1 && chart.id !== main?.id
        ? {
            onClick: () => {
              mutate((current) => {
                setMainChart(current, chart.songId, chart.id);
              });
              showToast(`${chartName} is now the main arrangement`);
            },
          }
        : undefined,
    download: { onClick: onDownload },
    delete: { onClick: onDelete },
  };
  const canGoTo = (submenu: Submenu) => submenu !== 'again' || canStartAgain(chart);

  function menu(current: Exclude<Page, 'again'>) {
    const [title, subtitle] =
      current === 'main'
        ? [songTitle, charts.length > 1 ? chartName : 'Chart options']
        : [SUBMENUS[current][0], current === 'song' ? songTitle : contents];
    return (
      <PillSheet
        key={current}
        title={title}
        subtitle={subtitle}
        ariaLabel="More chart actions"
        onClose={closeMenu}
        initialFocus={cameFrom ? `[data-submenu="${cameFrom}"]` : '.pill-sheet-item'}
        actions={
          current === 'main' ? (
            <>
              <PillIconCell
                label="Undo"
                divided={false}
                disabled={!onUndo}
                onClick={onUndo && wrapClose(onUndo)}
              >
                <Undo2 size={17} aria-hidden="true" />
              </PillIconCell>
              <PillIconCell
                label="Redo"
                divided={false}
                disabled={!onRedo}
                onClick={onRedo && wrapClose(onRedo)}
              >
                <Redo2 size={17} aria-hidden="true" />
              </PillIconCell>
            </>
          ) : (
            <button type="button" className="pill-sheet-back-btn" onClick={() => goBack(current)}>
              <ChevronLeft size={16} aria-hidden="true" />
              <span>Back</span>
            </button>
          )
        }
      >
        <div className="pill-sheet-list">
          {PAGES[current].map(({ actions: ids, submenus = [] }, index) => {
            const rows = ids.flatMap((id) => (all[id] ? [[id, all[id]] as const] : []));
            const pages = submenus.filter(canGoTo);
            if (!rows.length && !pages.length) return null;
            return (
              <div key={index} className="chart-actions-group">
                {rows.map(([id, action]) => (
                  <ChartActionRow
                    key={id}
                    id={id}
                    action={
                      action.checked === undefined
                        ? { ...action, onClick: wrapClose(action.onClick) }
                        : action
                    }
                  />
                ))}
                {pages.map((submenu) => (
                  <button
                    key={submenu}
                    type="button"
                    className="pill-sheet-item"
                    data-submenu={submenu}
                    onClick={() => openPage(submenu)}
                  >
                    {SUBMENUS[submenu][1]}
                    <span>{SUBMENUS[submenu][0]}</span>
                    <ChevronRight size={16} className="chart-actions-chevron" aria-hidden="true" />
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </PillSheet>
    );
  }

  return (
    <>
      {open &&
        (page === 'again' ? (
          <StartAgainSheet
            chart={chart}
            onBack={() => goBack('again')}
            onClose={closeMenu}
            onChoose={onStartAgain}
          />
        ) : (
          menu(page)
        ))}
      {listenOpen && song && (
        <ListenSheet
          song={song}
          bpm={chart.content.bpm}
          meter={chart.content.meter}
          onClose={() => setListenOpen(false)}
        />
      )}
      {detail === 'lyrics' && (
        <PillSheet
          sheetRef={detailSheetRef}
          title="Lyric text size"
          onClose={() => {
            saveFlash.reset();
            setDetail(null);
          }}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">{draft}px</span>
              <PillHeroButton
                type="submit"
                form={lyricsFormId}
                icon={<Check size={15} />}
                succeeded={saveFlash.succeeded}
                successLabel="Saved"
              >
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={lyricsFormId}
            onSubmit={(event) => {
              event.preventDefault();
              if (saveFlash.succeeded) return;
              onLyricSizeChange(Number(draft));
              saveFlash.trigger();
              detailSheetRef.current?.close({ bump: true, flashDelayMs: SUCCESS_CLOSE_MS });
            }}
          >
            <LyricSizeSlider value={Number(draft)} onChange={(value) => setDraft(String(value))} />
            <p className="lyric-size-sample" style={{ fontSize: `${draft}px` }}>
              {chart.source.lines[0]?.text || 'Lyric text size'}
            </p>
          </form>
        </PillSheet>
      )}
      {detail === 'meter' && (
        <SongMeterSheet
          content={chart.content}
          onSave={onMeterChange}
          onClose={() => setDetail(null)}
        />
      )}
      {detail === 'song' && (
        <PillSheet
          sheetRef={detailSheetRef}
          title="Song details"
          onBeforeDismiss={discard.onBeforeDismiss}
          onClose={() => {
            saveFlash.reset();
            setDetail(null);
          }}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <PillHeroButton
              type="submit"
              form={songFormId}
              icon={<Check size={15} />}
              succeeded={saveFlash.succeeded}
              successLabel="Saved"
              disabled={!titleDraft.trim()}
            >
              Save
            </PillHeroButton>
          }
        >
          <form
            id={songFormId}
            onSubmit={(event) => {
              event.preventDefault();
              const nextTitle = titleDraft.trim();
              if (!nextTitle || saveFlash.succeeded) return;
              mutate((lib) => {
                const stored = lib.songs.find((item) => item.id === chart.songId);
                if (!stored) return;
                stored.title = nextTitle;
                stored.artist = artistDraft.trim();
              });
              saveFlash.trigger();
              detailSheetRef.current?.close({
                bump: true,
                flashDelayMs: SUCCESS_CLOSE_MS,
                onAfterClose: () => showToast('Song updated'),
              });
            }}
          >
            <Field label="Song title">
              <input
                required
                maxLength={300}
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
            </Field>
            <Field label="Artist">
              <input
                maxLength={300}
                placeholder="Artist name"
                value={artistDraft}
                onChange={(event) => setArtistDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
      {discard.prompt}
    </>
  );
}

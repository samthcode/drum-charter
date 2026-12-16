'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Printer } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { useAppSearchParams as useSearchParams } from '@/lib/navigation';
import { artistLabel, pluralize } from '@/lib/format';
import { downloadFile } from '@/lib/library-store';
import { prefersReducedMotion } from '@/lib/motion';
import { resolveSetlistEntry, setlistDocument } from '@/lib/setlists';
import {
  EXPORT_FORMATS,
  EXPORT_LAYOUTS,
  EXPORT_LYRICS,
  PAGE_SIZE_PX,
  chartDocument,
  estimatePages,
  exportFileName,
  exportText,
  packColumns,
  printsWithOwnMargins,
  type ExportCover,
  type ExportDocument,
  type ExportFormat,
  type ExportSettings,
} from '@/lib/export';
import {
  EXPORT_TITLE_GAP,
  MORPH_DISTANCE,
  SNAP_IDLE_MS,
  morphPose,
  morphProgress,
  morphSamples,
  snapTarget,
  timelineOffset,
  type MorphGeometry,
  type MorphPose,
} from '@/lib/export-morph';
import type { Preferences } from '@/lib/preferences';
import { ChartDocument } from './document';
import { ChoiceDrawer } from './choice-drawer';
import { NotFoundPage } from './not-found';
import { PillAnchorLink, PillDock, PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { ErrorMessage, Switch } from './ui';
import { useWorkspace } from './workspace';
import styles from './export-page.module.css';

export type ExportTarget = { kind: 'chart' | 'setlist'; id: string };

type Subject = {
  title: string;
  /** A's short label and B's longer label under the title. */
  shortLabel: string;
  longLabel: string;
  eyebrow: string;
  backHref: string;
  backLabel: string;
  fileName: string;
  cover: ExportCover;
  coverEntries: { key: string; title: string; detail: string; note: string }[];
  documents: ExportDocument[];
  missing: boolean;
};

function useSubject(target: ExportTarget, settings: ExportSettings): Subject | null {
  const { library } = useWorkspace();
  // Opened from an arrangement on the song hub: Back returns there, keeping its Current.
  const hub = useSearchParams().get('hub');
  return useMemo(() => {
    if (target.kind === 'chart') {
      const chart = library.charts.find((item) => item.id === target.id);
      const song = chart && library.songs.find((item) => item.id === chart.songId);
      if (!chart || !song) return null;
      const name = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
      const isMain = mainChart(library.charts, song)?.id === chart.id;
      return {
        title: song.title,
        shortLabel: isMain ? 'Main' : name,
        longLabel: isMain ? 'Main arrangement' : `${name} arrangement`,
        eyebrow: 'Export · 1 song',
        backHref:
          hub === null ? `/charts/${chart.id}/edit` : songHubHref(song.id, hub || undefined),
        backLabel: hub === null ? 'Back to chart' : 'Back to arrangements',
        fileName: exportFileName({
          title: song.title,
          artist: song.artist,
          arrangement: chartsForSong(library.charts, song.id).length > 1 ? name : null,
        }),
        cover: null,
        coverEntries: [],
        documents: [{ key: chart.id, note: '', document: chartDocument(chart, song, settings) }],
        missing: false,
      };
    }
    const setlist = library.setlists.find((item) => item.id === target.id);
    if (!setlist) return null;
    const songs = pluralize(setlist.entries.length, 'song');
    const documents: ExportDocument[] = [];
    const coverEntries: Subject['coverEntries'] = [];
    let missing = false;
    for (const entry of setlist.entries) {
      const resolved = resolveSetlistEntry(library, entry);
      const document = setlistDocument(library, entry, settings);
      if (document) documents.push({ key: entry.id, note: entry.note, document });
      else missing = true;
      coverEntries.push({
        key: entry.id,
        title: resolved?.song.title ?? 'Missing song',
        detail: resolved
          ? `${artistLabel(resolved.song.artist)} · ${resolved.chart.content.name}`
          : 'Missing song',
        note: entry.note,
      });
    }
    return {
      title: setlist.name,
      shortLabel: songs,
      longLabel: `Running order + ${songs}`,
      eyebrow: `Export · ${songs}`,
      backHref: `/setlists/${setlist.id}`,
      backLabel: 'Back to setlist',
      fileName: exportFileName({ title: setlist.name }),
      cover: { name: setlist.name, notes: setlist.notes },
      coverEntries,
      documents,
      missing,
    };
  }, [library, target.kind, target.id, settings, hub]);
}

/** The printable pages: a setlist cover (if any) followed by one paper per song. */
function PrintPages({
  subject,
  paper,
  monochrome,
  layout,
  columnBreaks,
}: {
  subject: Subject;
  paper: ExportSettings['paper'];
  monochrome: boolean;
  layout: Preferences['printLayout'];
  columnBreaks: Record<string, number[]>;
}) {
  return (
    <>
      {subject.cover && (
        <section className={`chart-paper paper-${paper.toLowerCase()} setlist-cover`}>
          <header className="paper-header">
            <p className="eyebrow">DRUMCHARTER SETLIST</p>
            <h1>{subject.cover.name}</h1>
          </header>
          {subject.cover.notes && <p className="paper-notes">{subject.cover.notes}</p>}
          <ol>
            {subject.coverEntries.map((entry) => (
              <li key={entry.key}>
                <strong>{entry.title}</strong>
                <span>{entry.detail}</span>
                {entry.note && <p>{entry.note}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {subject.documents.map(({ key, note, document }, index) => (
        <div className="setlist-song" key={key} data-document-key={key}>
          <ChartDocument
            document={document}
            monochrome={monochrome}
            layout={layout}
            columnBreaks={columnBreaks[key]}
            transitionNote={note ? `Song ${index + 1} · Transition: ${note}` : undefined}
          />
        </div>
      ))}
    </>
  );
}

function offsetWithin(element: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = element;
  while (node && node !== root) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

/** Slack for the few pixels print can differ from the on-screen measurement. */
const PRINT_SLACK_PX = 12;
/** The document's 14 mm gutters, and the margin Safari adds around a printed page. */
const DOCUMENT_GUTTER_MM = 14;
const SAFARI_PRINT_MARGIN_MM = 16;
const mmToPx = (mm: number) => (mm * 96) / 25.4;

/**
 * Measure each two-column paper in the preview and pack its sections into printed pages.
 * Section heights do not depend on the packing (the column width is fixed), so measuring the
 * packed preview again gives the same answer. Later column pages are pushed to their page's
 * top so the preview pages line up with print.
 */
function measureColumns(sheet: HTMLElement, pageHeight: number, margin: number) {
  const breaks: Record<string, number[]> = {};
  for (const song of sheet.querySelectorAll<HTMLElement>('[data-document-key]')) {
    const paperEl = song.querySelector<HTMLElement>('.chart-paper');
    const sectionsEl = paperEl?.querySelector<HTMLElement>('.paper-sections');
    if (!paperEl || !sectionsEl) continue;
    const pagesEl = Array.from(sectionsEl.querySelectorAll<HTMLElement>('.paper-column-page'));
    for (const pageEl of pagesEl) pageEl.style.marginTop = '';
    const heights = Array.from(sectionsEl.querySelectorAll<HTMLElement>('.paper-section')).map(
      (section) => {
        const style = getComputedStyle(section);
        return section.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
      },
    );
    const gutter = parseFloat(getComputedStyle(paperEl).paddingBottom) || 0;
    const footerEl = paperEl.querySelector<HTMLElement>('.paper-footer');
    const footer = footerEl
      ? footerEl.offsetHeight + parseFloat(getComputedStyle(footerEl).marginTop)
      : 0;
    // Offsets resolve against the sheet (the paper is not positioned), so subtract its top.
    const paperTop = offsetWithin(paperEl, sheet).y;
    const top = offsetWithin(sectionsEl, sheet).y - paperTop;
    // The preview keeps its gutter as padding; in print the page margins play that part.
    const page = pageHeight - 2 * margin - PRINT_SLACK_PX;
    breaks[song.dataset.documentKey!] = packColumns(heights, page - (top - gutter), page, footer);
    pagesEl.forEach((pageEl, index) => {
      if (index === 0) return;
      const shift = index * pageHeight + gutter - (offsetWithin(pageEl, sheet).y - paperTop);
      if (shift > 0) pageEl.style.marginTop = `${shift}px`;
    });
  }
  return breaks;
}

/** A box relative to `root`, at sub-pixel precision (offsets round to whole pixels). */
function boxWithin(element: HTMLElement, root: HTMLElement) {
  const box = element.getBoundingClientRect();
  const origin = root.getBoundingClientRect();
  return {
    x: box.left - origin.left,
    y: box.top - origin.top,
    width: box.width,
    height: box.height,
  };
}

/** Space kept between layout A's last chip row and the dock. */
const EXPORT_DOCK_CLEARANCE = 16;
const PREVIEW_MIN_WIDTH = 80;

/** One animated element and its style at a pose. */
type Track = {
  element: HTMLElement;
  /** Faded-out tracks stop catching taps (and their plain text leaves the a11y tree). */
  fades: boolean;
  at: (pose: MorphPose) => { opacity?: string; transform?: string };
};

type MorphParts = { geo: MorphGeometry; tracks: Track[] };

function setFaded(element: HTMLElement, faded: boolean) {
  if (faded === element.hasAttribute('data-faded')) return;
  element.toggleAttribute('data-faded', faded);
  // Text that only labels a layout leaves the accessibility tree with it, so a screen reader
  // hears one title line rather than both layouts' versions.
  if (element.dataset.morphText === undefined) return;
  if (faded) element.setAttribute('aria-hidden', 'true');
  else element.removeAttribute('aria-hidden');
}

/** A PillSheet's scroll lock hides the dock; measure once it lets go. */
const scrollLocked = () => document.documentElement.dataset.scrollLocked === 'true';

type ScrollTimelineConstructor = new (options: {
  source: Element;
  axis: 'block';
}) => AnimationTimeline;

/** Scroll-driven animations run in step with the browser's own scrolling (Safari 26, Chrome). */
function scrollTimelineSupport(): ScrollTimelineConstructor | null {
  const candidate = (globalThis as { ScrollTimeline?: ScrollTimelineConstructor }).ScrollTimeline;
  return typeof candidate === 'function' ? candidate : null;
}

/**
 * Scroll-linked morph + idle snap over the page's own scroller. Layout is measured on load,
 * resize, font load and content change. Each element's pose curve is then sampled into
 * keyframes on a ScrollTimeline, so the browser moves it in the same frame as the scroll
 * (no main-thread lag on iOS). Without ScrollTimeline, a rAF fallback writes the same styles.
 */
function useExportMorph(ready: boolean, layoutKey: string) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const parts = useRef<MorphParts | null>(null);
  const animations = useRef<Animation[]>([]);
  const reduced = useRef(false);
  const snapTo = useRef<(p: 0 | 1) => void>(() => {});
  const reveal = useRef<(element: HTMLElement) => void>(() => {});

  const progress = useCallback(() => morphProgress(scrollerRef.current?.scrollTop ?? 0), []);

  /** Per scroll frame: only the faded flags; styles too when there is no scroll timeline. */
  const render = useCallback(() => {
    const current = parts.current;
    if (!current) return;
    const pose = morphPose(progress(), current.geo, reduced.current);
    const driven = animations.current.length > 0;
    for (const track of current.tracks) {
      const style = track.at(pose);
      if (!driven) Object.assign(track.element.style, style);
      if (track.fades) setFaded(track.element, Number(style.opacity) < 0.5);
    }
  }, [progress]);

  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    const stage = stageRef.current;
    if (!scroller || !stage || scrollLocked()) return;
    for (const animation of animations.current) animation.cancel();
    animations.current = [];
    const one = (selector: string) => stage.querySelector<HTMLElement>(selector);
    const all = (selector: string) => Array.from(stage.querySelectorAll<HTMLElement>(selector));
    const title = one('[data-morph-title]');
    const ghost = one('[data-morph-ghost]');
    const preview = one('[data-morph-preview]');
    const slot = one('[data-morph-slot]');
    if (!title || !ghost || !preview || !slot) return;
    const cards = all('[data-morph-card]');
    // Fit layout A between the header and the dock: the preview takes whatever height is left,
    // however many lines the title and chips wrap to.
    preview.style.width = '';
    const layoutA = preview.parentElement!;
    const dock = document.querySelector<HTMLElement>('.pill-dock');
    // Against the stage's resting place (sticky at the scroller's top), not where it sits now:
    // past layout B the stage has scrolled up, which would leave the preview too tall for A.
    const dockTop =
      (dock ? dock.getBoundingClientRect().top : scroller.clientHeight - 90) -
      scroller.getBoundingClientRect().top;
    const others = layoutA.offsetHeight - preview.offsetHeight;
    const room = dockTop - EXPORT_DOCK_CLEARANCE - layoutA.offsetTop - others;
    const ratio = preview.offsetWidth / preview.offsetHeight;
    const fitted = Math.max(PREVIEW_MIN_WIDTH, Math.min(preview.offsetWidth, room * ratio));
    preview.style.width = `${Math.floor(fitted)}px`;
    // Measure untransformed boxes at sub-pixel precision.
    title.style.transform = '';
    preview.style.transform = '';
    const geo: MorphGeometry = {
      titleA: boxWithin(title, stage),
      titleB: boxWithin(ghost, stage),
      titleSize: { width: title.offsetWidth, height: title.offsetHeight },
      previewA: boxWithin(preview, stage),
      previewB: boxWithin(slot, stage),
    };
    const cardStep = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : 0;
    const opacity = (value: number) => String(value);
    const rise = (x: number, y: number) => `translate3d(${x}px, ${y}px, 0)`;
    const fade = (pick: (pose: MorphPose) => number) => (element: HTMLElement) => ({
      element,
      fades: true,
      at: (pose: MorphPose) => ({ opacity: opacity(pick(pose)) }),
    });
    const tracks: Track[] = [
      { element: stage, fades: false, at: (pose) => ({ opacity: opacity(pose.stage) }) },
      {
        element: title,
        fades: false,
        at: (pose) => ({ transform: rise(pose.title.x, pose.title.y) }),
      },
      {
        element: preview,
        fades: false,
        at: (pose) => ({
          transform: `${rise(pose.preview.x, pose.preview.y)} scale(${pose.preview.scale})`,
        }),
      },
      ...all('[data-morph="a"]').map(fade((pose) => pose.aChrome)),
      ...all('[data-morph="b"]').map(fade((pose) => pose.bLabels)),
      ...all('[data-morph="panel"]').map(fade((pose) => pose.panel)),
      ...cards.map((element, i) => ({
        element,
        fades: true,
        at: (pose: MorphPose) => {
          const card = pose.cards[Math.min(i, pose.cards.length - 1)];
          return {
            opacity: opacity(card.opacity),
            transform: rise(-card.deal * i * cardStep, card.y),
          };
        },
      })),
      ...all('[data-morph-label]').map((element) => ({
        element,
        fades: true,
        at: (pose: MorphPose) => ({
          opacity: opacity(pose.cards[0].opacity),
          transform: rise(0, pose.cards[0].y),
        }),
      })),
      ...all('[data-morph-row]').map((element, i) => ({
        element,
        fades: true,
        at: (pose: MorphPose) => {
          const row = pose.rows[Math.min(i, pose.rows.length - 1)];
          return { opacity: opacity(row.opacity), transform: rise(0, row.y) };
        },
      })),
    ];
    parts.current = { geo, tracks };
    const pageWidth = Number(stage.dataset.pageWidth) || 794;
    preview.style.setProperty('--sheet-scale', String(preview.offsetWidth / pageWidth));
    const thumb = cards[0]?.firstElementChild as HTMLElement | null;
    if (thumb) stage.style.setProperty('--thumb-scale', String(thumb.offsetWidth / pageWidth));

    const ScrollTimeline = scrollTimelineSupport();
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    if (ScrollTimeline && maxScroll > 0) {
      const timeline = new ScrollTimeline({ source: scroller, axis: 'block' });
      const samples = morphSamples(reduced.current);
      const poses = samples.map((p) => morphPose(p, geo, reduced.current));
      const offsets = samples.map((p) => timelineOffset(p, maxScroll));
      animations.current = tracks.map(({ element, at }) => {
        const frames: Keyframe[] = poses.map((pose, i) => ({ ...at(pose), offset: offsets[i] }));
        // Past the morph (a tall settings list) everything holds layout B.
        if (offsets[offsets.length - 1] < 1)
          frames.push({ ...at(poses[poses.length - 1]), offset: 1 });
        element.style.opacity = '';
        element.style.transform = '';
        return element.animate(frames, { timeline, fill: 'both', easing: 'linear' });
      });
    }
    render();
  }, [render]);

  // Measure on load, when the content that shapes the layout changes, once web fonts settle,
  // when a sheet releases the scroll lock, and on resize (below) — never per frame.
  useLayoutEffect(() => {
    if (ready) measure();
  }, [ready, layoutKey, measure]);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    const unlock = new MutationObserver(() => {
      if (!scrollLocked()) measure();
    });
    unlock.observe(document.documentElement, { attributeFilter: ['data-scroll-locked'] });
    return () => {
      live = false;
      unlock.disconnect();
      for (const animation of animations.current) animation.cancel();
      animations.current = [];
    };
  }, [ready, measure]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!ready || !scroller) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncMotion = () => {
      const next = prefersReducedMotion();
      if (next === reduced.current) return;
      reduced.current = next;
      measure();
    };
    reduced.current = prefersReducedMotion();
    measure();
    media?.addEventListener?.('change', syncMotion);
    const motionObserver = new MutationObserver(syncMotion);
    motionObserver.observe(document.documentElement, { attributeFilter: ['data-motion'] });

    let frame = 0;
    let idle: number | null = null;
    let touching = false;
    let lastY = scroller.scrollTop;
    let direction: 'up' | 'down' = 'down';

    const clearIdle = () => {
      if (idle !== null) window.clearTimeout(idle);
      idle = null;
    };
    // The browser animates the snap with its own smooth scrolling, so the morph rides it.
    const scrollToProgress = (p: 0 | 1) => {
      clearIdle();
      const top = p * MORPH_DISTANCE;
      if (Math.abs(scroller.scrollTop - top) < 1) return;
      scroller.scrollTo({ top, behavior: reduced.current ? 'instant' : 'smooth' });
    };
    snapTo.current = scrollToProgress;
    // Once any snap has come to rest, scroll a focused setting up out from behind the dock.
    let revealFrame = 0;
    reveal.current = (element) => {
      cancelAnimationFrame(revealFrame);
      let last = -1;
      let still = 0;
      let frames = 0;
      const check = () => {
        const y = scroller.scrollTop;
        still = y === last ? still + 1 : 0;
        last = y;
        if (still < 3 && ++frames < 90) {
          revealFrame = requestAnimationFrame(check);
          return;
        }
        const dock = document.querySelector<HTMLElement>('.pill-dock');
        const limit =
          (dock ? dock.getBoundingClientRect().top : scroller.clientHeight) - EXPORT_DOCK_CLEARANCE;
        const hidden = element.getBoundingClientRect().bottom - limit;
        if (hidden > 0) {
          scroller.scrollBy({ top: hidden, behavior: reduced.current ? 'instant' : 'smooth' });
        }
      };
      revealFrame = requestAnimationFrame(check);
    };
    const settle = () => {
      idle = null;
      if (touching) return;
      const y = scroller.scrollTop;
      if (y > MORPH_DISTANCE) return;
      const p = morphProgress(y);
      if (p <= 0 || p >= 1) return;
      scrollToProgress(snapTarget(p, direction));
    };
    const armIdle = () => {
      clearIdle();
      idle = window.setTimeout(settle, SNAP_IDLE_MS);
    };
    const onScroll = () => {
      const y = scroller.scrollTop;
      if (y !== lastY) direction = y > lastY ? 'down' : 'up';
      lastY = y;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          render();
        });
      armIdle();
    };
    const onTouchStart = () => {
      touching = true;
      clearIdle();
    };
    const onTouchEnd = () => {
      touching = false;
      armIdle();
    };
    const onResize = () => measure();

    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      media?.removeEventListener?.('change', syncMotion);
      motionObserver.disconnect();
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
      clearIdle();
      cancelAnimationFrame(revealFrame);
      snapTo.current = () => {};
      reveal.current = () => {};
    };
  }, [ready, measure, render]);

  return { scrollerRef, stageRef, snapTo, reveal, progress };
}

function Chip({
  pressed,
  onClick,
  children,
  menu = false,
  disabled = false,
}: {
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
  menu?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.chip}
      disabled={disabled}
      aria-pressed={menu ? undefined : pressed}
      aria-haspopup={menu ? 'dialog' : undefined}
      onClick={onClick}
    >
      {!menu && pressed && <Check size={13} aria-hidden="true" />}
      {children}
      {menu && <ChevronDown size={13} aria-hidden="true" />}
    </button>
  );
}

function SettingRow({
  index,
  label,
  disabled = false,
  children,
}: {
  index: number;
  label: string;
  disabled?: boolean;
  children: (labelId: string) => ReactNode;
}) {
  const labelId = useId();
  return (
    <div className={styles.row} data-morph-row={index} data-disabled={disabled || undefined}>
      <span id={labelId}>{label}</span>
      {children(labelId)}
    </div>
  );
}

function PickerButton({
  labelId,
  value,
  onClick,
  disabled = false,
}: {
  labelId: string;
  value: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const valueId = useId();
  return (
    <button
      type="button"
      className={styles.rowValue}
      disabled={disabled}
      aria-labelledby={`${labelId} ${valueId}`}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <span id={valueId}>{value}</span>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  );
}

const PAPER_OPTIONS = [
  { value: 'A4', label: 'A4' },
  { value: 'Letter', label: 'US Letter' },
] as const;

export function ExportPage({ target }: { target: ExportTarget }) {
  const { ready } = useWorkspace();
  const { prefs, setPref } = usePreferences();
  const { showToast } = useToast();
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [picker, setPicker] = useState<'format' | 'paper' | 'lyrics' | null>(null);
  const [page, setPage] = useState(0);
  const [pageStarts, setPageStarts] = useState<number[]>([0]);
  // Two columns: where each measured column begins, per document (see `packColumns`).
  const [columnBreaks, setColumnBreaks] = useState<Record<string, number[]>>({});
  // Safari (every iOS browser) ignores print margins we set and adds its own, so there the
  // page uses Safari's margins as its gutters; elsewhere it sets 14 mm itself.
  const [browserMargins] = useState(
    () => typeof navigator !== 'undefined' && printsWithOwnMargins(navigator.userAgent),
  );
  const printMargin = mmToPx(browserMargins ? SAFARI_PRINT_MARGIN_MM : DOCUMENT_GUTTER_MM);
  // Paper heights depend on web fonts; count pages again once they settle.
  const [fontsSettled, setFontsSettled] = useState(false);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) setFontsSettled(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const settings = useMemo<ExportSettings>(
    () => ({
      paper: prefs.printPaper,
      lyrics: prefs.printLyrics,
      density: prefs.printDensity,
      cues: prefs.printCues,
    }),
    [prefs.printPaper, prefs.printLyrics, prefs.printDensity, prefs.printCues],
  );
  const subject = useSubject(target, settings);
  const sheetRef = useRef<HTMLDivElement>(null);
  // Anything that can move the resting layouts: labels, page count, paper and format.
  const layoutKey = [
    subject?.title,
    subject?.documents.length,
    pageStarts.length,
    format,
    prefs.printPaper,
    prefs.printLayout,
    prefs.printLyrics,
    prefs.printDensity,
  ].join('|');
  const { scrollerRef, stageRef, snapTo, reveal, progress } = useExportMorph(
    ready && Boolean(subject),
    layoutKey,
  );

  const paper = PAGE_SIZE_PX[prefs.printPaper];
  const layout = prefs.printLayout;
  const monochrome = prefs.printMonochrome;
  // Paper, colour and layout only shape printed pages.
  const isPdf = format === 'pdf';
  const text = useMemo(
    () =>
      subject && format !== 'pdf'
        ? exportText(subject.cover, subject.documents, format === 'markdown')
        : '',
    [subject, format],
  );

  // Estimate printed pages from the preview's unscaled paper heights.
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || format !== 'pdf') {
      setPageStarts([0]);
      return;
    }
    // Each paper starts on a new printed page, so pad it to whole pages in the preview.
    const papers = Array.from(sheet.querySelectorAll<HTMLElement>('.chart-paper'));
    for (const paperEl of papers) paperEl.style.minHeight = '';
    if (layout === 'columns') {
      const measured = measureColumns(sheet, paper.height, printMargin);
      setColumnBreaks((previous) =>
        JSON.stringify(previous) === JSON.stringify(measured) ? previous : measured,
      );
    }
    // Packed two-column papers already hold one column pair per printed page. Otherwise the
    // preview pads each paper with its gutters, and in print the page margins take their place.
    const counts = papers.map((paperEl) => {
      const columnPages = paperEl.querySelectorAll('.paper-column-page').length;
      if (columnPages) return columnPages;
      const gutter = parseFloat(getComputedStyle(paperEl).paddingBottom) || 0;
      return estimatePages([paperEl.offsetHeight - 2 * gutter], paper.height - 2 * printMargin);
    });
    papers.forEach((paperEl, i) => {
      paperEl.style.minHeight = `${counts[i] * paper.height}px`;
    });
    const starts: number[] = [];
    papers.forEach((paperEl, i) => {
      const top = offsetWithin(paperEl, sheet).y;
      for (let page = 0; page < counts[i]; page++) starts.push(top + page * paper.height);
    });
    setPageStarts((previous) =>
      previous.length === starts.length && previous.every((value, i) => value === starts[i])
        ? previous
        : starts.length
          ? starts
          : [0],
    );
  }, [subject, format, layout, monochrome, paper.height, fontsSettled, columnBreaks, printMargin]);

  const pages = pageStarts.length;
  const currentPage = Math.min(page, pages - 1);

  // Browsers (Safari included) name a saved PDF after the page title, so the export page is
  // titled after the export for as long as it is open. The app's metadata can rewrite the
  // title after navigation, so put it back whenever the head changes.
  const fileName = subject?.fileName;
  useEffect(() => {
    if (!fileName) return;
    const previous = document.title;
    const apply = () => {
      if (document.title !== fileName) document.title = fileName;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = previous;
    };
  }, [fileName]);

  if (!ready) return null;
  if (!subject)
    return (
      <NotFoundPage title="Nothing to export here">
        This {target.kind === 'chart' ? 'chart' : 'setlist'} isn’t saved on this device.
      </NotFoundPage>
    );

  const formatInfo = EXPORT_FORMATS.find((item) => item.value === format)!;
  const lyricsLabel = EXPORT_LYRICS.find((item) => item.value === settings.lyrics)!.label;
  const paperLabel = PAPER_OPTIONS.find((item) => item.value === settings.paper)!.label;
  const amount = format === 'pdf' ? pluralize(pages, 'page') : formatInfo.label;
  const summary =
    format === 'pdf'
      ? `PDF · ${settings.paper} · ${pluralize(pages, 'page')}`
      : `${formatInfo.label} · ${formatInfo.file}`;
  const disabled = subject.missing || subject.documents.length === 0;
  const aspect = `${paper.width} / ${paper.height}`;

  function runExport() {
    if (!subject || disabled) return;
    if (format === 'pdf') {
      window.print();
      return;
    }
    const markdown = format === 'markdown';
    downloadFile(
      `${subject.fileName}.${markdown ? 'md' : 'txt'}`,
      text,
      markdown ? 'text/markdown;charset=utf-8' : undefined,
    );
    showToast(markdown ? 'Markdown downloaded' : 'Plain text downloaded');
  }

  const sheetStyle = {
    width: `${paper.width}px`,
    transform: `scale(var(--sheet-scale, 0.3)) translate3d(0, ${-pageStarts[currentPage]}px, 0)`,
  } as CSSProperties;

  return (
    <div
      className={`page ${styles.page}`}
      data-paper-preview=""
      style={
        {
          '--export-title-gap': `${EXPORT_TITLE_GAP}px`,
          '--morph-distance': `${MORPH_DISTANCE}px`,
          '--paper-width': paper.width,
        } as CSSProperties
      }
    >
      <div ref={scrollerRef} className={`${styles.scroll} no-print`}>
        <div
          ref={stageRef}
          className={styles.stage}
          data-page-width={paper.width}
          onFocus={(event) => {
            // A closing sheet hands focus back before the page is live again.
            if (scrollLocked()) return;
            const target = event.target as HTMLElement;
            const p = progress();
            if (target.closest('[data-morph-layout="b"]')) {
              if (p < 1) snapTo.current(1);
              reveal.current(target.closest<HTMLElement>('[data-morph-row]') ?? target);
            } else if (p > 0 && target.closest('[data-morph="a"]')) snapTo.current(0);
          }}
        >
          {/* Layout A: preview first. The title and preview travel; the rest fades. */}
          <div className={styles.a}>
            <p className={styles.eyebrow} data-morph="a" data-morph-text>
              Export
            </p>
            <h1 data-morph-title className={styles.title} tabIndex={-1}>
              {subject.title}
            </h1>
            <p className={styles.sub} data-morph="a" data-morph-text>
              {subject.shortLabel} · {amount}
            </p>
            <div className={styles.segment} role="group" aria-label="Format" data-morph="a">
              {EXPORT_FORMATS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={format === item.value}
                  className={styles.segmentItem}
                  onClick={() => setFormat(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div
              data-morph-preview
              className={styles.preview}
              style={{ aspectRatio: aspect }}
              role="img"
              aria-label={`Preview of ${subject.title}, ${format === 'pdf' ? `page ${currentPage + 1} of ${pages}` : formatInfo.label}`}
            >
              <div
                ref={sheetRef}
                className={styles.sheet}
                style={sheetStyle}
                inert
                aria-hidden="true"
              >
                {format === 'pdf' ? (
                  <PrintPages
                    subject={subject}
                    paper={settings.paper}
                    monochrome={monochrome}
                    layout={layout}
                    columnBreaks={columnBreaks}
                  />
                ) : (
                  <pre className={styles.textSheet}>{text}</pre>
                )}
              </div>
            </div>
            <div className={styles.pager} data-morph="a">
              {format === 'pdf' && pages > 1 && pages <= 8 && (
                <div className={styles.dots} role="group" aria-label="Preview page">
                  {pageStarts.map((_, index) => (
                    <button
                      key={index}
                      type="button"
                      className={styles.dot}
                      aria-label={`Page ${index + 1}`}
                      aria-current={index === currentPage ? 'page' : undefined}
                      onClick={() => setPage(index)}
                    />
                  ))}
                </div>
              )}
              {format === 'pdf' && pages > 8 && (
                <div className={styles.dots} role="group" aria-label="Preview page">
                  <button
                    type="button"
                    className={styles.pageStep}
                    aria-label="Previous page"
                    disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                  </button>
                  <span className={styles.pageCount}>
                    {currentPage + 1} / {pages}
                  </span>
                  <button
                    type="button"
                    className={styles.pageStep}
                    aria-label="Next page"
                    disabled={currentPage >= pages - 1}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <div className={styles.chips} data-morph="a">
              <Chip
                pressed={!monochrome}
                disabled={!isPdf}
                onClick={() => setPref('printMonochrome', !monochrome)}
              >
                Colour
              </Chip>
              <Chip menu onClick={() => setPicker('lyrics')}>
                Lyrics · {lyricsLabel}
              </Chip>
              <Chip pressed={settings.cues} onClick={() => setPref('printCues', !settings.cues)}>
                Cues
              </Chip>
              <Chip menu disabled={!isPdf} onClick={() => setPicker('paper')}>
                {settings.paper}
              </Chip>
            </div>
          </div>

          {/* Layout B: thumbnail header, layout picker and settings list (in flow). */}
          <div data-morph-layout="b">
            <header className={styles.bHeader}>
              <div data-morph-slot className={styles.slot} style={{ aspectRatio: aspect }} />
              <div className={styles.bText}>
                <p className={styles.eyebrow} data-morph="b" data-morph-text>
                  {subject.eyebrow}
                </p>
                <div
                  data-morph-ghost
                  className={`${styles.title} ${styles.ghost}`}
                  aria-hidden="true"
                >
                  {subject.title}
                </div>
                <p className={styles.sub} data-morph="b" data-morph-text>
                  {subject.longLabel} · {amount}
                </p>
              </div>
            </header>
            <section className={styles.layouts} aria-labelledby="export-layout-label">
              <p id="export-layout-label" className={styles.groupLabel} data-morph-label>
                {format === 'pdf' ? 'Layout' : 'Layout · PDF only'}
              </p>
              <div className={styles.cards}>
                {EXPORT_LAYOUTS.map((item, index) => (
                  <button
                    key={item.value}
                    type="button"
                    className={styles.card}
                    data-morph-card={index}
                    aria-pressed={layout === item.value}
                    disabled={!isPdf}
                    onClick={() => setPref('printLayout', item.value)}
                  >
                    <span className={styles.cardThumb} aria-hidden="true">
                      {subject.documents[0] && (
                        <span
                          className={styles.cardSheet}
                          style={{ width: `${paper.width}px` }}
                          inert
                        >
                          <ChartDocument
                            document={subject.documents[0].document}
                            monochrome={monochrome}
                            layout={item.value}
                          />
                        </span>
                      )}
                    </span>
                    <span className={styles.cardLabel}>{item.label}</span>
                  </button>
                ))}
              </div>
            </section>
            <div className={styles.settings}>
              <div className={styles.panel} data-morph="panel" aria-hidden="true" />
              <SettingRow index={0} label="Format">
                {(id) => (
                  <PickerButton
                    labelId={id}
                    value={formatInfo.label}
                    onClick={() => setPicker('format')}
                  />
                )}
              </SettingRow>
              <SettingRow index={1} label="Paper" disabled={!isPdf}>
                {(id) => (
                  <PickerButton
                    labelId={id}
                    value={paperLabel}
                    disabled={!isPdf}
                    onClick={() => setPicker('paper')}
                  />
                )}
              </SettingRow>
              <SettingRow index={2} label="Colour" disabled={!isPdf}>
                {(id) => (
                  <Switch
                    aria-labelledby={id}
                    checked={!monochrome}
                    disabled={!isPdf}
                    onChange={(next) => setPref('printMonochrome', !next)}
                  />
                )}
              </SettingRow>
              <SettingRow index={3} label="Lyrics">
                {(id) => (
                  <PickerButton
                    labelId={id}
                    value={lyricsLabel}
                    onClick={() => setPicker('lyrics')}
                  />
                )}
              </SettingRow>
              <SettingRow index={4} label="Cues">
                {(id) => (
                  <Switch
                    aria-labelledby={id}
                    checked={settings.cues}
                    onChange={(next) => setPref('printCues', next)}
                  />
                )}
              </SettingRow>
              <SettingRow index={5} label="Compact" disabled={!isPdf}>
                {(id) => (
                  <Switch
                    aria-labelledby={id}
                    disabled={!isPdf}
                    checked={settings.density === 'compact'}
                    onChange={(next) => setPref('printDensity', next ? 'compact' : 'comfortable')}
                  />
                )}
              </SettingRow>
            </div>
            {subject.missing && (
              <div className={styles.notice}>
                <ErrorMessage>
                  A saved copy is missing. Restore its backup or remove the entry.
                </ErrorMessage>
              </div>
            )}
          </div>
        </div>
        <div className={styles.runway} aria-hidden="true" />
      </div>

      <PillDock
        className={styles.dock}
        anchor={
          <PillAnchorLink href={subject.backHref} label={subject.backLabel} divided>
            <ChevronLeft size={20} aria-hidden="true" />
          </PillAnchorLink>
        }
        idle={
          <>
            <span className="pill-mode-hint">{summary}</span>
            <PillHeroButton disabled={disabled} onClick={runExport}>
              {format === 'pdf' ? (
                <Printer size={15} aria-hidden="true" />
              ) : (
                <Download size={15} aria-hidden="true" />
              )}
              {format === 'pdf' ? 'Export PDF' : `Export ${format === 'markdown' ? '.md' : '.txt'}`}
            </PillHeroButton>
          </>
        }
      />

      {format === 'pdf' && (
        <div
          className={`setlist-print ${styles.print}`}
          data-print-margins={browserMargins ? 'browser' : undefined}
        >
          <PrintPages
            subject={subject}
            paper={settings.paper}
            monochrome={monochrome}
            layout={layout}
            columnBreaks={columnBreaks}
          />
        </div>
      )}
      <style media="print">{`@page { size: ${settings.paper};${browserMargins ? ' margin: 0;' : ''} }`}</style>

      {picker === 'format' && (
        <ChoiceDrawer
          title="Format"
          groupLabel="Export format"
          value={format}
          options={EXPORT_FORMATS.map(({ value, label }) => ({ value, label }))}
          onSelect={setFormat}
          onClose={() => setPicker(null)}
        />
      )}
      {picker === 'paper' && (
        <ChoiceDrawer
          title="Paper"
          groupLabel="Paper size"
          value={settings.paper}
          options={PAPER_OPTIONS}
          onSelect={(value) => setPref('printPaper', value)}
          onClose={() => setPicker(null)}
        />
      )}
      {picker === 'lyrics' && (
        <ChoiceDrawer
          title="Lyrics"
          groupLabel="Printed lyrics per section"
          value={settings.lyrics}
          options={EXPORT_LYRICS}
          onSelect={(value) => setPref('printLyrics', value)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

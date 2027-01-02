'use client';

import { guardDraftNavigation, openedFrom, useAppRouter as useRouter } from '@/lib/navigation';
import { ChevronRight, Plus, Scissors } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Chart, Song } from '@/lib/model';
import { newChartForSong } from '@/lib/chart-names';
import { newSong } from '@/lib/model-core';
import { pluralize } from '@/lib/format';
import {
  addScript,
  parseScript,
  scriptBars,
  scriptTimingScopes,
  scriptTooLong,
  type Script,
} from '@/lib/quick-input';
import { leaveAdded } from '@/lib/just-added';
import { noteText, sheetLabel, sheetLines } from '@/lib/sheet';
import { setSongMeter, songTempo } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { ChartTimeline } from './chart-timeline';
import { usePreferences } from './preferences';
import { useWorkspace } from './workspace';
import { useOpenChart } from './use-open-chart';
import { Button, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton } from './pill-dock';
import { SongArt } from './song-art';
import { SetScript } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

const CHART_LIMIT = 300;
const KEYBOARD_REVEAL_STEP = 24;
/** Clears both the floating footer and the 32px gradient fade painted by .page[data-keyboard]::after. */
const FOOTER_SCRIM_CLEARANCE = 36;

/** Measure the caret line box in viewport coordinates using the geometry-matched .scriptMirror. */
function measureMirrorCaretLine(
  mirror: HTMLElement,
  value: string,
  caret: number,
  lineHeight: number,
): { top: number; bottom: number } | null {
  const mirrorRect = mirror.getBoundingClientRect();
  if (!value.length) return { top: mirrorRect.top, bottom: mirrorRect.top + lineHeight };

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    textNodes.push(node as Text);
  }
  if (!textNodes.length) return null;

  const charRect = (charIndex: number): DOMRect | null => {
    let seen = 0;
    for (const node of textNodes) {
      const len = node.length;
      if (charIndex < seen + len) {
        const local = charIndex - seen;
        const range = document.createRange();
        range.setStart(node, local);
        range.setEnd(node, local + 1);
        const rects = [...range.getClientRects()].filter((r) => r.height > 0);
        if (rects.length) return rects.at(-1)!;
        const box = range.getBoundingClientRect();
        return box.height > 0 ? box : null;
      }
      seen += len;
    }
    return null;
  };

  const expandToLine = (rect: DOMRect) => {
    const pad = Math.max(0, (lineHeight - rect.height) / 2);
    return { top: rect.top - pad, bottom: rect.bottom + pad };
  };

  const clamped = Math.max(0, Math.min(value.length, caret));
  // Caret after a non-newline glyph (including soft-wrapped lines): measure that glyph.
  if (clamped > 0 && value[clamped - 1] !== '\n') {
    const r = charRect(clamped - 1);
    if (r) return expandToLine(r);
  }
  // Caret at start of a non-empty line, or on the trailing zero-width space after a trailing '\n'.
  if (clamped === value.length || value[clamped] !== '\n') {
    const r = charRect(clamped);
    if (r) return expandToLine(r);
  }
  // Caret on an empty middle line: step back to the nearest non-newline glyph and add line breaks.
  let probe = clamped - 1;
  let breaks = 0;
  while (probe >= 0 && value[probe] === '\n') {
    breaks += 1;
    probe -= 1;
  }
  if (probe >= 0) {
    const r = charRect(probe);
    if (r) {
      const base = expandToLine(r);
      return { top: base.top + breaks * lineHeight, bottom: base.bottom + breaks * lineHeight };
    }
  }
  return {
    top: mirrorRect.top + breaks * lineHeight,
    bottom: mirrorRect.top + (breaks + 1) * lineHeight,
  };
}

function readInitialDraftParams() {
  if (typeof window === 'undefined') return { title: '', artist: '' };
  const params = new URLSearchParams(window.location.search);
  return {
    title: (params.get('title') ?? '').slice(0, 300),
    artist: (params.get('artist') ?? '').slice(0, 300),
  };
}

/**
 * One-Step Quick Input for a brand-new chart (`/charts/new/quick`):
 * inline editable title/artist + script together, creating the chart only on commit so cancelling
 * never leaves empty ghost songs in the library.
 */
export function NewQuickInput() {
  const router = useRouter();
  const { library } = useWorkspace();
  const { prefs } = usePreferences();
  const { createFromScript } = useOpenChart();
  const [initial] = useState(readInitialDraftParams);
  const [title, setTitle] = useState(initial.title);
  const [artist, setArtist] = useState(initial.artist);

  // Keep the temporary preview chart stable while typing title or artist so timeline rows never remount.
  const draftChart = useMemo(() => {
    const chart = newChartForSong(
      'draft-song',
      [],
      undefined,
      library.looks?.defaultProfile ?? undefined,
    );
    setSongMeter(chart.content, prefs.defaultMeter);
    return chart;
  }, [library.looks?.defaultProfile, prefs.defaultMeter]);

  const draftSong = useMemo(
    () => newSong(title.trim() || 'Untitled song', artist.trim()),
    [title, artist],
  );

  return (
    <QuickInput
      chart={draftChart}
      song={draftSong}
      draft={{
        title,
        artist,
        initialTitle: initial.title,
        initialArtist: initial.artist,
        onTitleChange: setTitle,
        onArtistChange: setArtist,
        onCancel: () => {
          if (openedFrom()) router.back();
          else router.replace('/');
        },
        onCommit: (script, destination) => createFromScript(title, artist, script, destination),
      }}
    />
  );
}

/**
 * A chart typed as a list. It only ever adds: a lyric-free fresh chart commits straight to the
 * chart (with Arrange in Cut optional), a chart with lyrics goes on to Cut to place words, and
 * an existing chart keeps every section it has.
 */
export function QuickInput({
  chart,
  song,
  change,
  draft,
}: {
  chart: Chart;
  song: Song;
  change?: Change;
  draft?: {
    title: string;
    artist: string;
    initialTitle: string;
    initialArtist: string;
    onTitleChange: (value: string) => void;
    onArtistChange: (value: string) => void;
    onCancel: () => void;
    onCommit: (script: Script, destination: 'edit' | 'cut') => void;
  };
}) {
  const router = useRouter();
  const { prefs } = usePreferences();
  const page = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const lastCaretRef = useRef<number | null>(null);
  const discardSheetRef = useRef<PillSheetHandle>(null);
  const unguardRef = useRef<(() => void) | null>(null);
  const formId = useId();
  const keyboardInteractions = useVisualViewport(page);
  const [text, setText] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const rows = sheetLines(chart.content.sections);
  // Decided once, so the page does not change its mind as its own sections arrive.
  const [adding] = useState(!draft && rows.length > 0);
  const [after, setAfter] = useState<string | null>(() => rows.at(-1)?.id ?? null);

  const dirty = Boolean(
    draft &&
    (text.trim() || draft.title !== draft.initialTitle || draft.artist !== draft.initialArtist),
  );

  // Keep the active script/header line clear of the raised keyboard scrim and floating footer
  // without fighting deliberate scrolling when the caret is already visible above them.
  const revealEditingLine = useCallback(() => {
    const root = page.current;
    const active = document.activeElement;
    if (!root || root.dataset.keyboard !== 'true') return;
    if (
      !(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ||
      !root.contains(active)
    )
      return;
    const viewport = window.visualViewport;
    const vpTop = viewport ? Math.max(0, viewport.offsetTop) : 0;
    const vpBottom = viewport ? vpTop + viewport.height : window.innerHeight;
    const footerBox = footerRef.current?.getBoundingClientRect();
    const footerHeight = footerBox?.height || 54;
    // Use the footer's resting above-keyboard top even if useVisualViewport is mid-glide.
    const restingFooterTop = vpBottom - footerHeight - 8;
    const ceiling = Math.min(vpBottom, footerBox?.top ?? vpBottom, restingFooterTop);
    const safeTop = vpTop + 12;
    const safeBottom =
      ceiling - FOOTER_SCRIM_CLEARANCE > safeTop ? ceiling - FOOTER_SCRIM_CLEARANCE : ceiling - 8;
    if (safeBottom <= safeTop) return;

    const rect = active.getBoundingClientRect();
    let lineTop = rect.top;
    let lineBottom = rect.bottom;
    if (active instanceof HTMLTextAreaElement) {
      const style = getComputedStyle(active);
      const lineHeight = parseFloat(style.lineHeight) || 28;
      const caret =
        (active.selectionDirection === 'backward' ? active.selectionStart : active.selectionEnd) ??
        active.value.length;
      lastCaretRef.current = caret;
      const mirror = root.querySelector<HTMLElement>('[data-script-mirror]');
      const scrollBox = root.querySelector<HTMLElement>('[data-script-scroll]');
      const measured = mirror
        ? measureMirrorCaretLine(mirror, active.value, caret, lineHeight)
        : null;
      if (measured) {
        lineTop = measured.top;
        lineBottom = measured.bottom;
      } else {
        const padTop = parseFloat(style.paddingTop) || 0;
        const linesBefore = active.value.slice(0, caret).split('\n').length;
        lineBottom = Math.min(rect.bottom, rect.top + padTop + linesBefore * lineHeight);
        lineTop = Math.max(rect.top, lineBottom - lineHeight);
      }

      // First reveal inside .scriptScroll so long scripts keep the caret inside the editor box.
      if (scrollBox && scrollBox.scrollHeight > scrollBox.clientHeight + 1) {
        const scrollRect = scrollBox.getBoundingClientRect();
        const before = scrollBox.scrollTop;
        if (lineBottom > scrollRect.bottom - 4) {
          scrollBox.scrollTop += Math.ceil(lineBottom - (scrollRect.bottom - 4));
        } else if (lineTop < scrollRect.top + 4) {
          scrollBox.scrollTop -= Math.ceil(scrollRect.top + 4 - lineTop);
        }
        const delta = scrollBox.scrollTop - before;
        lineTop -= delta;
        lineBottom -= delta;
      }
    }

    if (lineBottom > safeBottom) {
      window.scrollBy({ top: Math.ceil(lineBottom - safeBottom), behavior: 'instant' });
    } else if (lineTop < safeTop) {
      window.scrollBy({ top: Math.floor(lineTop - safeTop), behavior: 'instant' });
    }
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    let lastHeight = viewport.height;
    const schedule = (waitForViewport = true) => {
      if (frame) cancelAnimationFrame(frame);
      if (!waitForViewport) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          revealEditingLine();
        });
        return;
      }
      // Run after useVisualViewport's rAF writes data-keyboard and --viewport-bottom-space.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          revealEditingLine();
        });
      });
    };
    const onResize = () => {
      const nextHeight = viewport.height;
      if (Math.abs(nextHeight - lastHeight) < KEYBOARD_REVEAL_STEP) return;
      lastHeight = nextHeight;
      schedule();
    };
    const onFocusIn = () => schedule();
    // Native selectionchange fires for taps, iOS spacebar-trackpad moves, arrow keys, and
    // programmatic setSelectionRange (whereas React's onSelect skips non-key WebKit moves).
    const onSelectionChange = () => {
      const root = page.current;
      const active = document.activeElement;
      if (!root || !(active instanceof HTMLTextAreaElement) || !root.contains(active)) return;
      const caret =
        (active.selectionDirection === 'backward' ? active.selectionStart : active.selectionEnd) ??
        active.value.length;
      if (caret === lastCaretRef.current) return;
      lastCaretRef.current = caret;
      schedule(false);
    };
    viewport.addEventListener('resize', onResize);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [revealEditingLine]);

  useEffect(() => {
    if (!dirty) return;
    const unguard = guardDraftNavigation(() => setConfirmDiscard(true));
    unguardRef.current = unguard;
    return () => {
      if (unguardRef.current === unguard) {
        unguardRef.current = null;
        unguard();
      }
    };
  }, [dirty]);

  const chartHref = `/charts/${chart.id}/edit`;
  const hasLyrics = chart.source.lines.length > 0;
  const script = useMemo(() => parseScript(text), [text]);
  const shown = useDeferredValue(script);
  const preview = useMemo(() => {
    if (!shown.entries.length) return null;
    const next: Chart = {
      ...chart,
      content: { ...chart.content, sections: structuredClone(chart.content.sections) },
    };
    const ids = addScript(next, shown, adding ? after : undefined);
    const added = next.content.sections.filter((section) => ids.includes(section.id));
    return { ids, added, content: next.content };
  }, [shown, chart, adding, after]);

  const count = script.entries.length;
  const room = CHART_LIMIT - chart.content.sections.length;
  const tooLong = scriptTooLong(script) + 1;
  const notice = tooLong
    ? `Shorten section ${tooLong}.`
    : count > room
      ? `Room for ${pluralize(room, 'more section')}.`
      : undefined;
  const canContinue = count > 0 && !notice;
  const bars = preview && scriptBars(preview.added);
  const summary = !count
    ? ''
    : [
        pluralize(count, 'section'),
        bars && pluralize(bars, 'bar'),
        preview && preview.content.bpm && !adding && tempoText(songTempo(preview.content)),
        preview && !adding && preview.content.meter,
      ]
        .filter(Boolean)
        .join(' · ');

  // Re-check after text edits and after the deferred summary header finishes resizing.
  useEffect(() => {
    const id = requestAnimationFrame(revealEditingLine);
    return () => cancelAnimationFrame(id);
  }, [text, summary, revealEditingLine]);

  const scopes = useMemo(
    () =>
      preview
        ? scriptTimingScopes(
            shown,
            preview.content,
            preview.added,
            adding,
            prefs.sectionNumbering,
            chart.content.bpm,
          )
        : [],
    [preview, shown, adding, prefs.sectionNumbering, chart.content.bpm],
  );

  function releaseGuard() {
    unguardRef.current?.();
    unguardRef.current = null;
  }

  function commit(destination: 'edit' | 'cut') {
    if (!canContinue) {
      setAnnouncement(notice ?? '');
      return;
    }
    if (draft) {
      releaseGuard();
      draft.onCommit(script, destination);
      return;
    }
    if (!change) return;
    let ids: string[] = [];
    change((current) => {
      ids = addScript(current, script, adding ? after : undefined);
      current.reviewed = true;
      current.view = 'chart';
    });
    if (!adding && destination === 'cut') {
      router.replace(`/charts/${chart.id}/cut?from=quick`);
      return;
    }
    if (adding) leaveAdded(chart.id, ids);
    router.replace(chartHref);
  }

  const primaryDestination: 'edit' | 'cut' = !adding && hasLyrics ? 'cut' : 'edit';
  const showCutOption = !adding && !hasLyrics;

  const nextActionLabel = adding
    ? count
      ? `Add ${pluralize(count, 'section')}`
      : 'Add sections'
    : hasLyrics
      ? 'Cut & assign lyrics'
      : 'Create chart';

  function handleDismiss() {
    if (draft) {
      if (dirty) {
        setConfirmDiscard(true);
        return;
      }
      draft.onCancel();
      return;
    }
    router.replace(chartHref);
  }

  return (
    <div
      ref={page}
      {...keyboardInteractions}
      className={styles.page}
      data-quick-input
      data-draft-dirty={dirty || Boolean(text.trim()) ? 'true' : undefined}
    >
      <div className={styles.scroll}>
        <header className={draft ? styles.draftHeader : styles.header}>
          {!draft && <SongArt song={song} />}
          {draft ? (
            <div className={styles.draftMeta}>
              <h1 className={styles.draftKicker}>Quick input</h1>
              <input
                type="text"
                className={styles.draftTitle}
                aria-label="Song title"
                placeholder="Untitled song"
                maxLength={300}
                value={draft.title}
                onChange={(event) => draft.onTitleChange(event.target.value)}
              />
              <input
                type="text"
                className={styles.draftArtist}
                aria-label="Artist (optional)"
                placeholder="Artist (optional)"
                maxLength={300}
                value={draft.artist}
                onChange={(event) => draft.onArtistChange(event.target.value)}
              />
            </div>
          ) : (
            <div>
              <p>{adding ? 'Quick input · adds to this chart' : 'Quick input'}</p>
              <h1>{song.title}</h1>
              {song.artist && <p>{song.artist}</p>}
            </div>
          )}
          <Button
            onClick={handleDismiss}
            title={draft ? 'Cancel quick input' : adding ? 'Back to the chart' : 'Skip quick input'}
          >
            {draft || adding ? 'Cancel' : 'Skip'}
          </Button>
        </header>
        <p className={styles.status} role="status">
          {announcement}
        </p>
        {adding && (
          <label className={styles.place}>
            <span>Add after</span>
            <select value={after ?? ''} onChange={(event) => setAfter(event.target.value || null)}>
              <option value="">The start</option>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.cue
                    ? `Cue: ${noteText(row) || 'Cue'}`
                    : (sheetLabel(row, rows, prefs.sectionNumbering) ?? 'Section')}
                </option>
              ))}
            </select>
          </label>
        )}
        <SetScript
          formId={formId}
          text={text}
          script={script}
          summary={summary}
          scopes={scopes}
          notice={notice}
          canReview={canContinue}
          onChange={(nextText) => {
            setText(nextText);
            setAnnouncement('');
          }}
          onReview={() => commit(primaryDestination)}
        />
        {preview && (
          <section className={styles.preview} aria-label="Preview">
            <ChartTimeline
              compact
              sections={sheetLines(preview.content.sections)}
              only={preview.ids}
              songBpm={preview.content.bpm}
              meter={preview.content.meter}
              tempoUnit={preview.content.tempoUnit}
            />
          </section>
        )}
      </div>
      <footer ref={footerRef} className={`gig-dock ${styles.footer}`}>
        {showCutOption && (
          <button
            type="button"
            className={styles.cutOption}
            disabled={!canContinue}
            onClick={() => commit('cut')}
          >
            <Scissors size={15} aria-hidden="true" />
            <span>Arrange in Cut</span>
          </button>
        )}
        <button type="submit" form={formId} className="gig-next" disabled={!canContinue}>
          <span>
            <strong>{nextActionLabel}</strong>
          </span>
          {adding ? (
            <Plus size={18} aria-hidden="true" />
          ) : (
            <ChevronRight size={20} aria-hidden="true" />
          )}
        </button>
      </footer>
      {confirmDiscard && draft && (
        <PillSheet
          sheetRef={discardSheetRef}
          title="Discard changes?"
          subtitle="This chart has not been created yet."
          initialFocus=".pill-sheet-dismiss"
          onClose={() => setConfirmDiscard(false)}
          closeLabel="Cancel"
          actions={
            <>
              <button
                type="button"
                className="pill-sheet-close-label"
                onClick={() => discardSheetRef.current?.close()}
              >
                Keep editing
              </button>
              <PillHeroButton
                onClick={() =>
                  discardSheetRef.current?.close({
                    onAfterClose: () => {
                      releaseGuard();
                      draft.onCancel();
                    },
                  })
                }
              >
                Discard
              </PillHeroButton>
            </>
          }
        >
          {null}
        </PillSheet>
      )}
    </div>
  );
}

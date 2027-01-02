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
import { DUR_MED, prefersReducedMotion } from '@/lib/motion';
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
import { isTextEntryElement, readViewportFrame, useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

const CHART_LIMIT = 300;
const KEYBOARD_REVEAL_STEP = 24;
/** Clears both the floating footer and the 32px gradient fade painted by .page[data-keyboard]::after. */
const FOOTER_SCRIM_CLEARANCE = 36;

type CaretBand = {
  top: number;
  bottom: number;
  primaryTop?: number;
  primaryBottom?: number;
};

/** Measure the caret line box in viewport coordinates using the geometry-matched .scriptMirror. */
function measureMirrorCaretLine(
  mirror: HTMLElement,
  value: string,
  caret: number,
  lineHeight: number,
): CaretBand | null {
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
  const prev = clamped > 0 && value[clamped - 1] !== '\n' ? charRect(clamped - 1) : null;
  const next = clamped < value.length && value[clamped] !== '\n' ? charRect(clamped) : null;
  if (prev && next) {
    const prevLine = expandToLine(prev);
    const nextLine = expandToLine(next);
    // At a soft-wrap boundary, prev ends the upper visual line and next starts the wrapped line.
    // Return both so callers can keep both lines in view (or fall back to the wrapped line).
    if (next.top >= prev.bottom - 2) {
      return {
        top: Math.min(prevLine.top, nextLine.top),
        bottom: Math.max(prevLine.bottom, nextLine.bottom),
        primaryTop: nextLine.top,
        primaryBottom: nextLine.bottom,
      };
    }
    return prevLine;
  }
  if (prev) return expandToLine(prev);
  if (next) return expandToLine(next);
  // Caret on the trailing zero-width space after a trailing '\n'.
  if (clamped === value.length) {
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

type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

/** Snap an offset to the nearest grapheme cluster boundary so edits never split emoji or combining marks. */
function snapToGraphemeBoundary(value: string, offset: number): number {
  const clamped = Math.max(0, Math.min(value.length, offset));
  if (
    clamped === 0 ||
    clamped === value.length ||
    typeof Intl === 'undefined' ||
    !('Segmenter' in Intl)
  ) {
    return clamped;
  }
  // Walk back to a safe ASCII or start boundary so Intl.Segmenter aligns cleanly on cluster starts.
  let windowStart = Math.max(0, clamped - 64);
  while (windowStart > 0 && value.charCodeAt(windowStart) >= 0x80) windowStart -= 1;
  let windowEnd = Math.min(value.length, clamped + 64);
  while (windowEnd < value.length && value.charCodeAt(windowEnd) >= 0x80) windowEnd += 1;

  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const hit = segmenter
    .segment(value.slice(windowStart, windowEnd))
    .containing(clamped - windowStart);
  if (!hit) return clamped;
  const start = windowStart + hit.index;
  const end = start + hit.segment.length;
  if (clamped === start || clamped === end) return clamped;
  return clamped - start < end - clamped ? start : end;
}

/**
 * Map a touch coordinate in viewport space to the nearest caret index using the browser's
 * native hit test on the geometry-matched .scriptMirror (handles soft wraps, RTL/bidi, and
 * large scripts in O(log N) layout time instead of scanning every code unit).
 */
function caretOffsetAtPoint(
  mirror: HTMLElement,
  textarea: HTMLTextAreaElement,
  clientX: number,
  clientY: number,
): number | null {
  const value = textarea.value;
  if (!value.length) return 0;

  const doc = document as CaretDocument;
  const prevTaPointer = textarea.style.pointerEvents;
  const prevMirrorPointer = mirror.style.pointerEvents;
  const prevMirrorVisibility = mirror.style.visibility;
  const prevMirrorSelect = mirror.style.userSelect;
  let offsetNode: Node | null = null;
  let offset = 0;

  try {
    textarea.style.pointerEvents = 'none';
    mirror.style.pointerEvents = 'auto';
    mirror.style.visibility = 'visible';
    mirror.style.userSelect = 'text';
    if (typeof doc.caretPositionFromPoint === 'function') {
      const pos = doc.caretPositionFromPoint(clientX, clientY);
      if (pos && mirror.contains(pos.offsetNode)) {
        offsetNode = pos.offsetNode;
        offset = pos.offset;
      }
    }
    if (!offsetNode && typeof doc.caretRangeFromPoint === 'function') {
      const range = doc.caretRangeFromPoint(clientX, clientY);
      if (range && mirror.contains(range.startContainer)) {
        offsetNode = range.startContainer;
        offset = range.startOffset;
      }
    }
  } finally {
    textarea.style.pointerEvents = prevTaPointer;
    mirror.style.pointerEvents = prevMirrorPointer;
    mirror.style.visibility = prevMirrorVisibility;
    mirror.style.userSelect = prevMirrorSelect;
  }

  if (!offsetNode) return null;

  let globalOffset: number | null = null;
  if (offsetNode.nodeType === Node.TEXT_NODE) {
    let seen = 0;
    const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node === offsetNode) {
        globalOffset = seen + offset;
        break;
      }
      seen += (node as Text).length;
    }
  } else {
    const range = document.createRange();
    range.setStart(mirror, 0);
    const targetChild = offsetNode.childNodes[offset] ?? null;
    if (targetChild) range.setEndBefore(targetChild);
    else range.setEnd(offsetNode, offsetNode.childNodes.length);
    globalOffset = range.toString().length;
  }

  if (globalOffset === null) return null;
  return snapToGraphemeBoundary(value, globalOffset);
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
  const scrollTweenRef = useRef<{ cancel: () => void } | null>(null);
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

  const computeSafeBand = useCallback((overrideHeight?: number) => {
    const viewport = window.visualViewport;
    const vpTop = viewport ? Math.max(0, viewport.offsetTop) : 0;
    const vpHeight = overrideHeight ?? (viewport ? viewport.height : window.innerHeight);
    const vpBottom = vpTop + vpHeight;
    const footerBox = footerRef.current?.getBoundingClientRect();
    const footerHeight = footerBox?.height || 54;
    // Use the footer's resting above-keyboard top even if useVisualViewport is mid-glide.
    const restingFooterTop = vpBottom - footerHeight - 8;
    const ceiling =
      overrideHeight !== undefined
        ? restingFooterTop
        : Math.min(vpBottom, footerBox?.top ?? vpBottom, restingFooterTop);
    const safeTop = vpTop + 12;
    const safeBottom =
      ceiling - FOOTER_SCRIM_CLEARANCE > safeTop ? ceiling - FOOTER_SCRIM_CLEARANCE : ceiling - 8;
    return { safeTop, safeBottom };
  }, []);

  const measureActiveLine = useCallback(
    (
      root: HTMLElement,
      active: HTMLTextAreaElement | HTMLInputElement,
      safeSpan: number,
    ): { top: number; bottom: number; scrollBox: HTMLElement | null } => {
      const rect = active.getBoundingClientRect();
      if (!(active instanceof HTMLTextAreaElement)) {
        return { top: rect.top, bottom: rect.bottom, scrollBox: null };
      }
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
        if (
          measured.primaryTop !== undefined &&
          measured.primaryBottom !== undefined &&
          measured.bottom - measured.top > safeSpan
        ) {
          return { top: measured.primaryTop, bottom: measured.primaryBottom, scrollBox };
        }
        return { top: measured.top, bottom: measured.bottom, scrollBox };
      }
      const padTop = parseFloat(style.paddingTop) || 0;
      const linesBefore = active.value.slice(0, caret).split('\n').length;
      const bottom = Math.min(rect.bottom, rect.top + padTop + linesBefore * lineHeight);
      const top = Math.max(rect.top, bottom - lineHeight);
      return { top, bottom, scrollBox };
    },
    [],
  );

  // Keep the active script/header line clear of the raised keyboard scrim and floating footer
  // without fighting deliberate scrolling when the caret is already visible above them.
  const revealEditingLine = useCallback(
    (smooth = false) => {
      scrollTweenRef.current?.cancel();
      scrollTweenRef.current = null;
      const root = page.current;
      const active = document.activeElement;
      if (!root || root.dataset.keyboard !== 'true') return;
      if (
        !(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ||
        !root.contains(active)
      )
        return;
      const { safeTop, safeBottom } = computeSafeBand();
      if (safeBottom <= safeTop) return;

      const measured = measureActiveLine(root, active, safeBottom - safeTop);
      let lineTop = measured.top;
      let lineBottom = measured.bottom;
      const scrollBox = measured.scrollBox;

      // First compute any scroll needed inside .scriptScroll so long scripts keep the caret inside.
      let boxDelta = 0;
      if (scrollBox && scrollBox.scrollHeight > scrollBox.clientHeight + 1) {
        const scrollRect = scrollBox.getBoundingClientRect();
        const maxTop = scrollBox.scrollHeight - scrollBox.clientHeight;
        let nextTop = scrollBox.scrollTop;
        if (lineBottom > scrollRect.bottom - 4) {
          nextTop = Math.min(maxTop, nextTop + Math.ceil(lineBottom - (scrollRect.bottom - 4)));
        } else if (lineTop < scrollRect.top + 4) {
          nextTop = Math.max(0, nextTop - Math.ceil(scrollRect.top + 4 - lineTop));
        }
        boxDelta = nextTop - scrollBox.scrollTop;
        lineTop -= boxDelta;
        lineBottom -= boxDelta;
      }

      let winDelta = 0;
      if (lineBottom > safeBottom) {
        winDelta = Math.ceil(lineBottom - safeBottom);
      } else if (lineTop < safeTop) {
        winDelta = Math.floor(lineTop - safeTop);
      }
      if (!boxDelta && !winDelta) return;

      if (!smooth || prefersReducedMotion()) {
        if (scrollBox && boxDelta) scrollBox.scrollTop += boxDelta;
        if (winDelta) window.scrollBy({ top: winDelta, behavior: 'instant' });
        return;
      }

      // Glide page scroll over DUR_MED with the same cubic ease-out as glideViewport so opening
      // or resizing the keyboard moves the page and floating footer in lockstep.
      const startY = window.scrollY;
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const targetY = Math.max(0, Math.min(maxY, startY + winDelta));
      const startBoxTop = scrollBox ? scrollBox.scrollTop : 0;
      const targetBoxTop = scrollBox ? startBoxTop + boxDelta : 0;
      if (Math.abs(targetY - startY) < 1 && Math.abs(targetBoxTop - startBoxTop) < 1) return;

      let raf = 0;
      const start = performance.now();
      const cancel = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      };
      const step = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - start) / DUR_MED));
        const eased = 1 - Math.pow(1 - t, 3);
        if (scrollBox && boxDelta) {
          scrollBox.scrollTop = Math.round(startBoxTop + (targetBoxTop - startBoxTop) * eased);
        }
        if (winDelta) {
          window.scrollTo({
            top: Math.round(startY + (targetY - startY) * eased),
            behavior: 'instant',
          });
        }
        if (t < 1) {
          raf = requestAnimationFrame(step);
        } else {
          raf = 0;
          if (scrollTweenRef.current?.cancel === cancel) scrollTweenRef.current = null;
        }
      };
      scrollTweenRef.current = { cancel };
      raf = requestAnimationFrame(step);
    },
    [computeSafeBand, measureActiveLine],
  );

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    let lastHeight = viewport.height;
    let shrinkBaselineHeight: number | null = null;
    let pendingSmooth = false;
    let lastTapTime = 0;
    let tapStart: { x: number; y: number; target: HTMLTextAreaElement } | null = null;

    const cancelSmoothReveal = () => {
      if (frame && pendingSmooth) {
        cancelAnimationFrame(frame);
        frame = 0;
        pendingSmooth = false;
      }
      shrinkBaselineHeight = null;
      scrollTweenRef.current?.cancel();
      scrollTweenRef.current = null;
    };

    const schedule = (waitForViewport = true, smooth = false) => {
      if (frame) cancelAnimationFrame(frame);
      pendingSmooth = smooth;
      const run = () => {
        frame = 0;
        const runSmooth = pendingSmooth;
        pendingSmooth = false;
        shrinkBaselineHeight = null;
        revealEditingLine(runSmooth);
      };
      if (!waitForViewport) {
        frame = requestAnimationFrame(run);
        return;
      }
      // Run after useVisualViewport's rAF writes data-keyboard and --viewport-bottom-space.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(run);
      });
    };

    const onResize = () => {
      const nextHeight = viewport.height;
      const delta = nextHeight - lastHeight;
      // Ignore offset-only visual-viewport pans so deliberate manual scrolling is never yanked.
      if (Math.abs(delta) < 1) return;
      // On viewport growth: cancel immediately if the keyboard is actually dismissing, or
      // retarget smoothly if the keyboard stayed up while a reveal was pending/gliding (e.g.
      // shrink-then-grow bounce 280->315 or emoji bar closing mid-glide, which stops cleanly
      // if already clear at the larger height).
      if (delta > 0) {
        shrinkBaselineHeight = null;
        lastHeight = nextHeight;
        const root = page.current;
        const active = document.activeElement;
        const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
        const { keyboardOpen } = readViewportFrame({
          layoutHeight,
          viewportHeight: nextHeight,
          viewportTop: viewport.offsetTop,
          zoomed: viewport.scale > 1.05,
          textFocused: Boolean(root && root.contains(active) && isTextEntryElement(active)),
        });
        if (!keyboardOpen) {
          cancelSmoothReveal();
        } else if ((frame && pendingSmooth) || scrollTweenRef.current) {
          // Stop the obsolete contraction tween synchronously so it never coasts for two frames
          // past the larger height, then retarget smoothly if the caret still needs revealing.
          cancelSmoothReveal();
          schedule(true, true);
        }
        return;
      }
      if (-delta >= KEYBOARD_REVEAL_STEP) {
        shrinkBaselineHeight = null;
        lastHeight = nextHeight;
        schedule(true, true);
        return;
      }
      // Small or stepped keyboard contractions (< 24px): keep the caret clear if it was visible
      // before the contraction (or mid-reveal), without undoing deliberate manual scrolling.
      if (shrinkBaselineHeight === null) shrinkBaselineHeight = lastHeight;
      lastHeight = nextHeight;
      const root = page.current;
      const active = document.activeElement;
      if (
        !root ||
        root.dataset.keyboard !== 'true' ||
        !(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) ||
        !root.contains(active)
      ) {
        return;
      }
      const prevBand = computeSafeBand(shrinkBaselineHeight);
      const line = measureActiveLine(
        root,
        active,
        Math.max(1, prevBand.safeBottom - prevBand.safeTop),
      );
      let visibleTop = prevBand.safeTop;
      let visibleBottom = prevBand.safeBottom;
      if (line.scrollBox && line.scrollBox.scrollHeight > line.scrollBox.clientHeight + 1) {
        const scrollRect = line.scrollBox.getBoundingClientRect();
        visibleTop = Math.max(visibleTop, scrollRect.top);
        visibleBottom = Math.min(visibleBottom, scrollRect.bottom);
      }
      const wasVisible =
        Boolean((frame && pendingSmooth) || scrollTweenRef.current) ||
        (visibleBottom > visibleTop &&
          line.top >= visibleTop - 4 &&
          line.bottom <= visibleBottom + 4);
      if (wasVisible) schedule(true, true);
    };

    const onFocusIn = () => schedule(true, true);
    const onFocusOut = (event: FocusEvent) => {
      const root = page.current;
      const next = event.relatedTarget;
      if (root && next instanceof Element && root.contains(next) && isTextEntryElement(next)) {
        return;
      }
      cancelSmoothReveal();
    };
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
      // In WebKit, click fires before selectionchange on a tap to a different offset: preserve
      // the smooth reveal queued by that tap instead of downgrading it to a 1-frame snap.
      const keepSmooth = Boolean(frame && pendingSmooth) || performance.now() - lastTapTime < 120;
      schedule(false, keepSmooth);
    };

    const onKeyDown = () => {
      lastTapTime = 0;
    };

    const onPointerDown = (event: PointerEvent) => {
      cancelSmoothReveal();
      const root = page.current;
      if (
        root &&
        event.target instanceof HTMLTextAreaElement &&
        root.contains(event.target) &&
        event.isPrimary
      ) {
        tapStart = { x: event.clientX, y: event.clientY, target: event.target };
      } else {
        tapStart = null;
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!tapStart) return;
      if (Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 10) {
        tapStart = null;
      }
    };
    const onClick = (event: MouseEvent) => {
      const start = tapStart;
      tapStart = null;
      const root = page.current;
      if (
        !start ||
        !root ||
        event.target !== start.target ||
        document.activeElement !== start.target ||
        start.target.selectionStart !== start.target.selectionEnd
      ) {
        return;
      }
      // Tapping the textarea (at the same or a new caret index) glides it back into view smoothly.
      lastTapTime = performance.now();
      schedule(false, true);
    };

    viewport.addEventListener('resize', onResize);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('keydown', onKeyDown, { passive: true });
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('click', onClick);
    window.addEventListener('touchstart', cancelSmoothReveal, { passive: true });
    window.addEventListener('wheel', cancelSmoothReveal, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      cancelSmoothReveal();
      viewport.removeEventListener('resize', onResize);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('click', onClick);
      window.removeEventListener('touchstart', cancelSmoothReveal);
      window.removeEventListener('wheel', cancelSmoothReveal);
    };
  }, [computeSafeBand, measureActiveLine, revealEditingLine]);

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
    const id = requestAnimationFrame(() => revealEditingLine(false));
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
      onTouchEnd={(event) => {
        const target = event.target;
        const wasUnfocused =
          target instanceof HTMLTextAreaElement && document.activeElement !== target;
        const touch = event.changedTouches[0];
        keyboardInteractions.onTouchEnd(event);
        if (
          wasUnfocused &&
          touch &&
          document.activeElement === target &&
          event.isDefaultPrevented()
        ) {
          const mirror = page.current?.querySelector<HTMLElement>('[data-script-mirror]');
          if (mirror) {
            const offset = caretOffsetAtPoint(mirror, target, touch.clientX, touch.clientY);
            if (offset !== null) {
              target.setSelectionRange(offset, offset);
              lastCaretRef.current = offset;
            }
          }
        }
      }}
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

'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Check, ChevronDown, ChevronUp, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import {
  copySourceLines,
  editLyricCopy,
  editLyricCopyLine,
  lyricCopyText,
  toggleLyricCue,
} from '@/lib/lyric-links';
import { uid, type LyricLine, type LyricSource, type Section } from '@/lib/model-core';
import { pluralize } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';
import { barText, noteText } from '@/lib/sheet';
import { Button, ErrorMessage, IconButton, PillSheet, type PillSheetHandle } from './ui';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { focusInPlace } from './use-visual-viewport';
import checkboxStyles from './checkbox.module.css';

type Mode = 'choose' | 'edit';
type LyricCopy = Pick<Section, 'lines' | 'cueIds'>;

function revealCopyLine(container: HTMLDivElement, target: HTMLElement | null) {
  const row = target?.closest<HTMLElement>('.section-lyric-copy-line');
  if (!row || !container.contains(row) || !container.clientHeight) return;
  const bottom = row.offsetTop + Math.min(row.offsetHeight, container.clientHeight);
  if (row.offsetTop < container.scrollTop) container.scrollTop = row.offsetTop;
  else if (bottom > container.scrollTop + container.clientHeight)
    container.scrollTop = bottom - container.clientHeight;
}

export function SectionLyricEditor({
  section,
  source: songSource,
  label,
  onSave,
  onClose,
  sizeControl,
}: {
  section: Section;
  source: LyricSource;
  label: string;
  onSave: (copy: LyricCopy) => void;
  onClose: () => void;
  sizeControl?: ReactNode;
}) {
  const [source] = useState(() => structuredClone(songSource));
  const [firstSourceId] = useState(
    () => source.lines.find((line) => section.lines.some((copy) => copy.id === line.id))?.id,
  );
  const [draft, setDraft] = useState(() => structuredClone(section));
  const [raw, setRaw] = useState(() => lyricCopyText(section.lines));
  const [textDirty, setTextDirty] = useState(false);
  const [chosen, setChosen] = useState(
    () =>
      new Set(
        source.lines
          .filter((line) =>
            section.lines.some((copy) => copy.id === line.id && copy.text === line.text),
          )
          .map((line) => line.id),
      ),
  );
  const [manualCopy, setManualCopy] = useState(() => {
    const selected = source.lines.filter((line) => chosen.has(line.id));
    return (
      selected.length !== section.lines.length ||
      selected.some((line, index) => line.id !== section.lines[index].id)
    );
  });
  const [mode, setMode] = useState<Mode>(source.lines.length ? 'choose' : 'edit');
  const [anchor, setAnchor] = useState<number | null>(null);
  const lastAnchor = useRef<number | null>(null);
  const [query, setQuery] = useState('');
  const [match, setMatch] = useState(0);
  const [error, setError] = useState('');
  const body = useRef<HTMLFormElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const inputs = useRef(new Map<string, HTMLTextAreaElement>());
  const copyScroll = useRef<HTMLDivElement>(null);
  const [blankLine] = useState<LyricLine>(() => ({
    id: `lyric-${uid()}`,
    text: '',
    stanza: 0,
    time: null,
  }));
  const tabs = useRef<HTMLDivElement>(null);
  const id = useId();
  const term = query.trim();
  const matches = term
    ? source.lines.flatMap((line, index) =>
        line.text.toLowerCase().includes(term.toLowerCase()) ? [index] : [],
      )
    : [];
  const matchIndex = matches.length
    ? ((match % matches.length) + matches.length) % matches.length
    : 0;
  const activeMatch = matches[matchIndex];
  const bars = barText(section);
  const notes = noteText(section);
  const meta = [bars && `${bars} bars`, notes].filter(Boolean).join(' · ');
  const empty = !raw.trim();

  useEffect(() => {
    const container = copyScroll.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      // Keep the active line inside the list as the keyboard contracts it.
      // Scrolling the document here would compete with Safari's viewport pan.
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement) revealCopyLine(container, focused);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const row = firstSourceId && rows.current.get(firstSourceId);
      if (row && scroll.current) scroll.current.scrollTop = row.offsetTop;
    });
    return () => cancelAnimationFrame(frame);
  }, [firstSourceId]);
  useEffect(() => {
    if (!term || activeMatch === undefined) return;
    const row = rows.current.get(source.lines[activeMatch].id);
    const container = scroll.current;
    if (!row || !container) return;
    container.scrollTo({
      top: Math.max(0, row.offsetTop - (container.clientHeight - row.offsetHeight) / 2),
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }, [term, activeMatch, source]);

  function toggleCueLine(lineId: string) {
    setDraft((current) => {
      const next = { ...current, cueIds: [...current.cueIds] };
      toggleLyricCue(next, lineId);
      return next;
    });
  }
  function select(ids: Set<string>) {
    const lines = copySourceLines(source, [...ids]);
    setChosen(ids);
    setDraft((current) => {
      const retained = current.cueIds.filter((cue) => ids.has(cue));
      const firstLine = !current.lines.length ? lines.find((line) => line.text.trim()) : undefined;
      return {
        ...current,
        lines,
        cueIds: retained.length || !firstLine ? retained : [firstLine.id],
      };
    });
    setRaw(lyricCopyText(lines));
    setTextDirty(false);
    setManualCopy(false);
    setError('');
  }
  function range(index: number, shift: boolean) {
    if (anchor === null && !shift) {
      setAnchor(index);
      lastAnchor.current = index;
      select(new Set([source.lines[index].id]));
    } else {
      const start = anchor ?? lastAnchor.current ?? index;
      select(
        new Set(
          source.lines
            .slice(Math.min(start, index), Math.max(start, index) + 1)
            .map((line) => line.id),
        ),
      );
      lastAnchor.current = start;
      setAnchor(null);
    }
  }
  function prepared() {
    return textDirty ? editLyricCopy(draft, raw) : draft;
  }
  function changeMode(next: Mode) {
    try {
      const copy = prepared();
      if (textDirty) {
        setChosen(
          new Set(
            source.lines
              .filter((line) =>
                copy.lines.some((item) => item.id === line.id && item.text === line.text),
              )
              .map((line) => line.id),
          ),
        );
      }
      setDraft(copy);
      setTextDirty(false);
      setError('');
      setAnchor(null);
      flushSync(() => setMode(next));
      tabs.current
        ?.querySelector<HTMLButtonElement>(`[data-lyric-mode="${next}"]`)
        ?.focus({ preventScroll: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the section text.');
    }
  }
  const editableLines = draft.lines.length ? draft.lines : [blankLine];
  function commitText(next: Section) {
    setDraft(next);
    setRaw(lyricCopyText(next.lines));
    setTextDirty(true);
    setManualCopy(true);
    setError('');
  }
  function editLine(lineId: string, text: string, caret?: number) {
    try {
      const current = draft.lines.length ? draft : { ...draft, lines: [blankLine] };
      const index = current.lines.findIndex((line) => line.id === lineId);
      const next = editLyricCopyLine(current, lineId, text);
      const added = next.lines.length - current.lines.length;
      if (added > 0) {
        flushSync(() => commitText(next));
        const target = inputs.current.get(next.lines[index + added].id);
        focusInPlace(target);
        const at = caret ?? target?.value.length ?? 0;
        target?.setSelectionRange(at, at);
        const container = copyScroll.current;
        if (container) revealCopyLine(container, target ?? null);
      } else commitText(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the lyric line.');
    }
  }

  const formId = `${id}-form`;
  const sheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const words = ({ lines, cueIds }: LyricCopy) => JSON.stringify([lines, cueIds]);
  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && (textDirty || words(draft) !== words(section)),
    sheet: sheetRef,
    what: 'Your changes to these lyrics have not been saved.',
  });

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title={label}
        subtitle={meta || undefined}
        size="tall"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus={source.lines.length ? '[data-lyric-mode="choose"]' : '.pill-sheet-dismiss'}
        className="section-lyric-modal"
        actions={
          <>
            {sizeControl && <div className="pill-sheet-size">{sizeControl}</div>}
            <span className="pill-sheet-context">
              {manualCopy ? 'Local copy' : `${pluralize(draft.lines.length, 'line')}`}
            </span>
            <PillHeroButton
              type="submit"
              form={formId}
              kind={empty ? 'danger' : 'primary'}
              icon={empty ? <Trash2 size={14} /> : <Check size={15} />}
              succeeded={!empty && saveFlash.succeeded}
              successLabel="Saved"
              className="section-lyric-save"
              disabled={empty && !section.lines.length}
            >
              {empty
                ? 'Clear section lyrics'
                : mode === 'edit' || manualCopy
                  ? 'Save section'
                  : `Use ${pluralize(draft.lines.length, 'line')}`}
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          ref={body}
          className="section-lyric-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (saveFlash.succeeded) return;
            try {
              onSave(prepared());
              if (!empty) saveFlash.trigger();
              sheetRef.current?.close({
                bump: true,
                flashDelayMs: empty ? 0 : SUCCESS_CLOSE_MS,
              });
            } catch (reason) {
              setError(
                reason instanceof Error ? reason.message : 'The section could not be saved.',
              );
            }
          }}
        >
          {source.lines.length > 0 && (
            <div
              ref={tabs}
              className="dock-segment section-lyric-mode"
              role="tablist"
              aria-label="Lyric editing mode"
              style={
                { '--view-index': mode === 'choose' ? 0 : 1, '--view-count': 2 } as CSSProperties
              }
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next =
                  event.key === 'Home'
                    ? 'choose'
                    : event.key === 'End'
                      ? 'edit'
                      : mode === 'choose'
                        ? 'edit'
                        : 'choose';
                changeMode(next);
              }}
            >
              <span className="dock-view-plate" aria-hidden="true" />
              {(['choose', 'edit'] as const).map((item) => (
                <button
                  key={item}
                  id={`${id}-${item}-tab`}
                  type="button"
                  role="tab"
                  data-lyric-mode={item}
                  aria-selected={mode === item}
                  aria-controls={`${id}-${item}-panel`}
                  tabIndex={mode === item ? 0 : -1}
                  onClick={() => changeMode(item)}
                >
                  {item === 'choose' ? 'Choose lines' : 'Edit copy'}
                </button>
              ))}
            </div>
          )}
          <div
            id={`${id}-choose-panel`}
            className="section-lyric-choose"
            role="tabpanel"
            aria-labelledby={`${id}-choose-tab`}
            hidden={mode !== 'choose'}
          >
            <div className="section-lyric-find">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label="Find in full song"
                placeholder="Find in full song…"
                value={query}
                maxLength={300}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setMatch(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    setMatch((current) => current + (event.shiftKey ? -1 : 1));
                  }
                }}
              />
              <output aria-live="polite">
                {term
                  ? matches.length
                    ? `${matchIndex + 1}/${matches.length}`
                    : 'No matches'
                  : ''}
              </output>
              {matches.length > 1 && (
                <>
                  <IconButton
                    label="Previous match"
                    onClick={() => setMatch((current) => current - 1)}
                  >
                    <ChevronUp size={16} aria-hidden="true" />
                  </IconButton>
                  <IconButton label="Next match" onClick={() => setMatch((current) => current + 1)}>
                    <ChevronDown size={16} aria-hidden="true" />
                  </IconButton>
                </>
              )}
            </div>
            <div className="section-lyric-selection">
              <span>
                {anchor === null ? 'Tap first + last for a range' : 'Now tap the last line'}
              </span>
              <div>
                <output aria-live="polite">{chosen.size} selected</output>
                <IconButton
                  label="Clear selected lines"
                  disabled={!chosen.size}
                  onClick={() => {
                    setAnchor(null);
                    select(new Set());
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
            <div ref={scroll} className="section-lyric-source" aria-label="Full song text">
              <div className="section-lyric-source-lines">
                {source.lines.map((line, index) => {
                  const selected = chosen.has(line.id);
                  return (
                    <div
                      key={line.id}
                      ref={(node) => {
                        if (node) rows.current.set(line.id, node);
                        else rows.current.delete(line.id);
                      }}
                      className="section-lyric-source-line"
                      data-break={index > 0 && line.stanza !== source.lines[index - 1].stanza}
                      data-selected={selected}
                      data-head={
                        selected &&
                        (!chosen.has(source.lines[index - 1]?.id) ||
                          line.stanza !== source.lines[index - 1]?.stanza)
                      }
                      data-tail={
                        selected &&
                        (!chosen.has(source.lines[index + 1]?.id) ||
                          line.stanza !== source.lines[index + 1]?.stanza)
                      }
                      data-anchor={index === anchor}
                      data-current-match={index === activeMatch}
                    >
                      <label>
                        <input
                          type="checkbox"
                          className={checkboxStyles.checkbox}
                          checked={selected}
                          aria-label={`Include line ${index + 1}: ${line.text}`}
                          onChange={(event) => {
                            const ids = new Set(chosen);
                            if (event.target.checked) ids.add(line.id);
                            else ids.delete(line.id);
                            setAnchor(null);
                            select(ids);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="section-lyric-range"
                        aria-label={`${anchor === null ? 'Start' : 'End'} range at line ${index + 1}: ${line.text}`}
                        onClick={(event) => range(index, event.shiftKey)}
                      >
                        <HighlightedLyric text={line.text} query={term} />
                      </button>
                      <IconButton
                        label={`Pin cue line ${index + 1}: ${line.text}`}
                        className="section-lyric-pin"
                        disabled={!selected}
                        aria-pressed={draft.cueIds.includes(line.id)}
                        onClick={() => toggleCueLine(line.id)}
                      >
                        <Pin size={15} aria-hidden="true" />
                      </IconButton>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div
            id={`${id}-edit-panel`}
            className="section-lyric-edit"
            role={source.lines.length ? 'tabpanel' : undefined}
            aria-labelledby={source.lines.length ? `${id}-edit-tab` : undefined}
            hidden={mode !== 'edit'}
          >
            <div className="section-lyric-edit-tools">
              <p>Only this section changes. Pin lines for cues.</p>
              <IconButton
                label="Clear section copy"
                disabled={!raw.trim()}
                onClick={() => commitText({ ...draft, lines: [], cueIds: [] })}
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            </div>
            <div
              ref={copyScroll}
              className="section-lyric-copy-lines"
              role="group"
              aria-label={`${label} lyric copy`}
            >
              {editableLines.map((line, index) => (
                <div
                  key={line.id}
                  className="section-lyric-copy-line"
                  data-break={index > 0 && line.stanza !== editableLines[index - 1].stanza}
                >
                  <div className="section-lyric-copy-field" data-copy-text={line.text || ' '}>
                    <textarea
                      ref={(node) => {
                        if (node) inputs.current.set(line.id, node);
                        else inputs.current.delete(line.id);
                      }}
                      rows={1}
                      aria-label={`${label} lyric line ${index + 1}`}
                      value={line.text}
                      maxLength={60_000}
                      placeholder="Write a lyric line…"
                      onChange={(event) => editLine(line.id, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        const field = event.currentTarget;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          editLine(
                            line.id,
                            `${line.text.slice(0, field.selectionStart)}\n${line.text.slice(field.selectionEnd)}`,
                            0,
                          );
                        } else if (
                          event.key === 'Backspace' &&
                          field.selectionStart === 0 &&
                          field.selectionEnd === 0 &&
                          index > 0
                        ) {
                          event.preventDefault();
                          const previous = editableLines[index - 1];
                          try {
                            const next = editLyricCopyLine(
                              {
                                ...draft,
                                lines: draft.lines.filter((item) => item.id !== line.id),
                                cueIds: [
                                  ...new Set(
                                    draft.cueIds.map((cue) =>
                                      cue === line.id ? previous.id : cue,
                                    ),
                                  ),
                                ],
                              },
                              previous.id,
                              previous.text + line.text,
                            );
                            flushSync(() => commitText(next));
                            const target = inputs.current.get(previous.id);
                            focusInPlace(target);
                            target?.setSelectionRange(previous.text.length, previous.text.length);
                          } catch (reason) {
                            setError(
                              reason instanceof Error ? reason.message : 'Check the lyric line.',
                            );
                          }
                        }
                      }}
                    />
                  </div>
                  <IconButton
                    label={`Pin copy line ${index + 1}: ${line.text}`}
                    className="section-lyric-pin"
                    disabled={!line.text.trim()}
                    aria-pressed={draft.cueIds.includes(line.id)}
                    onClick={() => toggleCueLine(line.id)}
                  >
                    <Pin size={15} aria-hidden="true" />
                  </IconButton>
                </div>
              ))}
              <Button
                kind="ghost"
                className="section-lyric-add-line"
                onClick={() => {
                  const last = editableLines.at(-1)!;
                  editLine(last.id, `${last.text}\n`, 0);
                }}
              >
                <Plus size={14} aria-hidden="true" /> Add line
              </Button>
            </div>
          </div>
          <ErrorMessage>{error}</ErrorMessage>
          <p className="sr-only">
            {manualCopy
              ? 'Copy edited · song text stays unchanged'
              : `Copies to ${label} · song text stays unchanged`}
          </p>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

function HighlightedLyric({ text, query }: { text: string; query: string }) {
  const index = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + query.length)}</mark>
      {text.slice(index + query.length)}
    </>
  );
}

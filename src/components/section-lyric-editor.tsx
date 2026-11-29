'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, ChevronUp, Pin, Search, X } from 'lucide-react';
import { copySourceLines, editLyricCopy, lyricCopyText, toggleLyricCue } from '@/lib/lyric-links';
import type { LyricSource, Section } from '@/lib/model';
import { barText, noteText } from '@/lib/sheet';
import { Button, ErrorMessage, IconButton, Modal } from './ui';
import checkboxStyles from './checkbox.module.css';

type Mode = 'choose' | 'edit';
type LyricCopy = Pick<Section, 'lines' | 'cueIds'>;

export function SectionLyricEditor({
  section,
  source: songSource,
  label,
  onSave,
  onClose,
}: {
  section: Section;
  source: LyricSource;
  label: string;
  onSave: (copy: LyricCopy) => void;
  onClose: () => void;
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
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const body = useRef<HTMLFormElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const textarea = useRef<HTMLTextAreaElement>(null);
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
    const dialog = body.current?.closest('dialog');
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    const fit = () => {
      dialog.dataset.shortViewport = String(viewport.height < 500);
      dialog.style.setProperty('--lyric-viewport-height', `${viewport.height}px`);
      dialog.style.setProperty(
        '--lyric-viewport-bottom',
        `${Math.max(0, innerHeight - viewport.height - viewport.offsetTop)}px`,
      );
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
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
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }, [term, activeMatch, source]);
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  function close() {
    if (closeTimer.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      return;
    }
    setClosing(true);
    closeTimer.current = setTimeout(onClose, 220);
  }
  function select(ids: Set<string>) {
    const lines = copySourceLines(source, [...ids]);
    setChosen(ids);
    setDraft((current) => ({
      ...current,
      lines,
      cueIds: current.cueIds.filter((cue) => ids.has(cue)),
    }));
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
  function changeMode(next: Mode, focusInput = false) {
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
      if (focusInput && next === 'edit') textarea.current?.focus();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the section text.');
    }
  }

  return (
    <Modal
      title={label}
      onClose={close}
      initialFocus={source.lines.length ? '[data-lyric-mode="choose"]' : '.modal-head button'}
      className={`section-lyric-modal ${closing ? 'is-closing' : ''}`}
    >
      {meta && (
        <p className="section-lyric-meta" title={meta}>
          {meta}
        </p>
      )}
      <form
        ref={body}
        className="section-lyric-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (closing || closeTimer.current) return;
          try {
            onSave(prepared());
            close();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'The section could not be saved.');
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
              tabs.current
                ?.querySelector<HTMLButtonElement>(`[data-lyric-mode="${next}"]`)
                ?.focus();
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
                onClick={() => changeMode(item, true)}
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
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setMatch((current) => current + (event.shiftKey ? -1 : 1));
                }
              }}
            />
            <output aria-live="polite">
              {term ? (matches.length ? `${matchIndex + 1}/${matches.length}` : 'No matches') : ''}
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
                      onClick={() =>
                        setDraft((current) => {
                          const next = { ...current, cueIds: [...current.cueIds] };
                          toggleLyricCue(next, line.id);
                          return next;
                        })
                      }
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
          <p>Only this section changes.</p>
          <textarea
            ref={textarea}
            aria-label={`${label} lyric copy`}
            value={raw}
            maxLength={60_000}
            placeholder="Write this section’s lyrics…"
            onChange={(event) => {
              setRaw(event.target.value);
              setTextDirty(true);
              setManualCopy(true);
              setError('');
            }}
          />
        </div>
        <ErrorMessage>{error}</ErrorMessage>
        <footer className="section-lyric-footer">
          <p>
            {manualCopy
              ? 'Copy edited · song text stays unchanged'
              : `Copies to ${label} · song text stays unchanged`}
          </p>
          <div>
            <Button className="section-lyric-cancel" disabled={closing} onClick={close}>
              Cancel
            </Button>
            <Button
              kind="primary"
              className="section-lyric-save"
              type="submit"
              disabled={closing || (empty && !section.lines.length)}
            >
              {empty
                ? 'Clear section lyrics'
                : mode === 'edit' || manualCopy
                  ? 'Save section'
                  : `Use ${draft.lines.length} ${draft.lines.length === 1 ? 'line' : 'lines'}`}
            </Button>
          </div>
        </footer>
      </form>
    </Modal>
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

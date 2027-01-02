'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { ArrowRight, Check, Search } from 'lucide-react';
import { contentSheetIds } from '@/lib/model-core';
import { pluralize } from '@/lib/format';
import type { Chart, LyricSource, Song } from '@/lib/model';
import { parseLyrics } from '@/lib/sectioning';
import { api } from '@/lib/music-api';
import {
  hasTimedLyrics,
  matchSource,
  plainLyrics,
  rankLyrics,
  type LyricsMatch,
} from '@/lib/lyrics';
import {
  Button,
  Busy,
  durationLabel,
  ErrorMessage,
  Field,
  PillSheet,
  type PillSheetHandle,
} from './ui';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton } from './pill-dock';
import { focusInPlace } from './use-visual-viewport';
import checkboxStyles from './checkbox.module.css';

const SECTIONS_NOTES = {
  replace:
    'Replaces this chart’s sections, with their bars, notes and cues. {sheets}Undo is in More.',
  keep: 'Keeps this chart’s sections and their lyrics; clears the song’s lyrics and written cues. Undo is in More.',
  copy: 'Makes a new arrangement from these lyrics. This chart stays as it is.',
  copyKeep:
    'Makes a new arrangement that keeps these sections and their lyrics, without written cues. This chart stays as it is.',
  unchanged: 'These lyrics and timing are already in use, so there is nothing to replace.',
};
const INSTRUCTION_ONLY = 'Add lyrics or a section heading, such as [Verse].';

/** The source Use these lyrics imports, from the edited text and the chosen edition. */
function prepareSource(raw: string, selected: LyricsMatch | null): LyricSource {
  const parsed = parseLyrics(raw, selected ? 'lrclib' : 'manual');
  parsed.raw = plainLyrics(raw);
  return selected ? matchSource(selected, raw) : parsed;
}

/** Text compared regardless of line endings and trailing spaces. */
function sameText(a: string, b: string) {
  const tidy = (text: string) =>
    text
      .split(/\r\n?|\n/)
      .map((line) => line.trimEnd())
      .join('\n')
      .trim();
  return tidy(a) === tidy(b);
}

export function SourceImport({
  chart,
  song,
  onClose,
  onImport,
  sizeControl,
}: {
  chart: Chart;
  song: Song;
  onClose: () => void;
  sizeControl?: ReactNode;
  onImport: (
    source: LyricSource,
    asCopy: boolean,
    instrumental: boolean,
    signal?: AbortSignal,
  ) => void | Promise<void>;
}) {
  const id = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const artistInput = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState(plainLyrics(chart.source.raw));
  const [editingLyrics, setEditingLyrics] = useState(!raw.trim());
  const [selected, setSelected] = useState<LyricsMatch | null>(null);
  const [artistOpen, setArtistOpen] = useState(false);
  const [error, setError] = useState('');
  const [asCopy, setAsCopy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(song.artist);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    matches: LyricsMatch[];
    error: string;
  } | null>(null);
  const queryTitle = title.trim();
  const queryArtist = artist.trim();
  const queryKey = JSON.stringify([queryTitle, queryArtist, attempt]);
  const currentResult = result?.key === queryKey ? result : null;
  const matches = useMemo(
    () => rankLyrics(currentResult?.matches ?? [], song.duration),
    [currentResult, song.duration],
  );
  const busy = Boolean(queryTitle && !currentResult);
  const sectioned = chart.content.sections.length > 0;
  const sheetCount = contentSheetIds(chart.content).length;
  // Validation and import read the same source, so what passes is what is used.
  const prepared = useMemo(() => {
    try {
      return prepareSource(raw, selected);
    } catch {
      return null; // Too long: Use these lyrics explains why.
    }
  }, [raw, selected]);
  // Lines or headings are something to use (and to section from); a bare instruction such as
  // [Repeat chorus] is not. An instrumental recording may be used with no words at all.
  const usable = !prepared || prepared.lines.length > 0 || prepared.markers.length > 0;
  const keepsSections = Boolean(selected?.instrumental) && !raw.trim();
  // Using the same lyrics (and timing) again would only throw the chart's sections, or the
  // timing a plain copy of the words lacks, away.
  const unchanged =
    !asCopy &&
    !keepsSections &&
    sameText(plainLyrics(raw), plainLyrics(chart.source.raw)) &&
    (!selected || sameText(selected.timedLyrics, chart.source.timing?.raw ?? ''));
  // Any words or headings replace the sections; an instrumental with none keeps them; a new
  // arrangement leaves them alone. Every note shares one place, sized to the longest, so choosing
  // an edition or the import option never moves the list.
  const sectionsNote: keyof typeof SECTIONS_NOTES = asCopy
    ? keepsSections
      ? 'copyKeep'
      : 'copy'
    : unchanged
      ? 'unchanged'
      : keepsSections
        ? 'keep'
        : 'replace';
  const sheetsGo = sheetCount
    ? `Removes ${pluralize(sheetCount, 'sheet')} from the chart. Scores stay in Sheet Music. `
    : '';
  const problem = error || (raw.trim() && !usable ? INSTRUCTION_ONLY : '');
  const listedSelection = matches.find((match) => match.id === selected?.id);
  const optionId = (match: LyricsMatch) => `${id}-edition-${match.id}`;
  const sheet = useRef<PillSheetHandle>(null);
  // Found lyrics can be found again. Only words typed or pasted here would be lost.
  const offered = selected ? selected.lyrics || selected.timedLyrics : chart.source.raw;
  const discard = useDiscardGuard({
    dirty: !applying && !!raw.trim() && !sameText(raw, plainLyrics(offered)),
    sheet,
    what: 'The lyrics you typed have not been used.',
  });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!queryTitle) return;
    const controller = new AbortController();
    api<LyricsMatch[]>(
      { action: 'lyrics', title: queryTitle, artist: queryArtist },
      controller.signal,
    )
      .then((found) => {
        if (!controller.signal.aborted) setResult({ key: queryKey, matches: found, error: '' });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setResult({
            key: queryKey,
            matches: [],
            error: reason instanceof Error ? reason.message : 'Lyrics lookup failed.',
          });
      });
    return () => controller.abort();
  }, [queryTitle, queryArtist, queryKey]);

  function choose(match: LyricsMatch, scroll = false) {
    setSelected(match);
    setRaw(plainLyrics(match.lyrics || match.timedLyrics));
    setEditingLyrics(false);
    setError('');
    if (scroll) document.getElementById(optionId(match))?.scrollIntoView({ block: 'nearest' });
  }
  function browse(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || busy || !matches.length) return;
    const index = matches.findIndex((match) => match.id === selected?.id);
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % matches.length;
    else if (event.key === 'ArrowUp') next = index <= 0 ? matches.length - 1 : index - 1;
    else if (event.key === 'Enter') next = Math.max(0, index);
    else return;
    event.preventDefault();
    choose(matches[next], true);
  }
  function changeArtist() {
    flushSync(() => setArtistOpen(true));
    focusInPlace(artistInput.current);
  }
  function finishArtist() {
    flushSync(() => setArtistOpen(false));
    focusInPlace(titleInput.current);
  }
  async function apply() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setApplying(true);
    try {
      await onImport(
        prepareSource(raw, selected),
        asCopy,
        !!selected?.instrumental,
        controller.signal,
      );
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : 'Please check the lyrics.');
    } finally {
      if (!controller.signal.aborted) setApplying(false);
    }
  }

  return (
    <>
      <PillSheet
        sheetRef={sheet}
        title="Choose lyrics"
        subtitle={
          sectioned ? (
            <span className="lyric-command-note">
              {(Object.keys(SECTIONS_NOTES) as (keyof typeof SECTIONS_NOTES)[]).map((key) => (
                <span
                  key={key}
                  id={key === sectionsNote ? `${id}-replaces` : undefined}
                  aria-hidden={key === sectionsNote ? undefined : true}
                >
                  {SECTIONS_NOTES[key].replace('{sheets}', sheetsGo)}
                </span>
              ))}
            </span>
          ) : undefined
        }
        size="tall"
        scroll="inner"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus="[data-lyric-search]"
        className="lyric-command"
        actions={
          <>
            {sizeControl && <div className="pill-sheet-size">{sizeControl}</div>}
            <span id={`${id}-keyboard`} className="pill-sheet-context lyric-command-keys">
              ↑↓ Browse · ↵ Preview
            </span>
            <PillHeroButton
              disabled={applying || unchanged || (!usable && !keepsSections)}
              aria-describedby={sectioned ? `${id}-replaces` : undefined}
              onClick={() => void apply()}
            >
              {applying ? (
                <Busy>Using lyrics…</Busy>
              ) : (
                <>
                  Use these lyrics
                  <ArrowRight size={15} aria-hidden="true" />
                </>
              )}
            </PillHeroButton>
          </>
        }
      >
        <div className="lyric-command-body">
          <div className="lyric-command-search">
            <Search size={18} aria-hidden="true" />
            <input
              ref={titleInput}
              data-lyric-search
              type="search"
              role="combobox"
              aria-label="Song title"
              aria-autocomplete="list"
              aria-expanded={matches.length > 0}
              aria-controls={`${id}-editions`}
              aria-activedescendant={listedSelection ? optionId(listedSelection) : undefined}
              aria-describedby={`${id}-keyboard`}
              value={title}
              maxLength={160}
              placeholder="Search a song title…"
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={browse}
            />
          </div>
          <div className="lyric-command-context">
            {artistOpen ? (
              <label className="lyric-command-artist">
                <span>Artist</span>
                <input
                  ref={artistInput}
                  aria-label="Artist"
                  value={artist}
                  maxLength={160}
                  placeholder="Any artist"
                  onChange={(event) => setArtist(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      finishArtist();
                    }
                  }}
                />
              </label>
            ) : (
              <span>{artist || 'Any artist'}</span>
            )}
            <Button
              kind="ghost"
              className="lyric-command-quiet"
              aria-expanded={artistOpen}
              onClick={artistOpen ? finishArtist : changeArtist}
            >
              {artistOpen ? 'Done' : 'Change artist'}
            </Button>
          </div>
          <div className="lyric-command-list-heading">
            <span>Recordings</span>
            <span role="status" aria-live="polite">
              {busy ? <Busy>Finding lyrics…</Busy> : `${matches.length} results`}
            </span>
          </div>
          <div
            id={`${id}-editions`}
            className="lyric-command-results"
            role="listbox"
            aria-label="Lyric editions"
            aria-busy={busy}
            onKeyDown={browse}
          >
            {matches.map((match) => (
              <button
                key={match.id}
                id={optionId(match)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={selected?.id === match.id}
                className="lyric-command-option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(match)}
              >
                <span className="lyric-command-copy">
                  <strong>{match.title}</strong>
                  <span>{match.artist || 'Artist not set'}</span>
                  <small>
                    {match.album ? `${match.album} · ` : ''}
                    {durationLabel(match.duration)}
                    {hasTimedLyrics(match) && (
                      <>
                        {' · '}
                        <span className="lyric-command-timed">Timed</span>
                      </>
                    )}
                    {match.instrumental ? ' · Instrumental' : ''}
                    {song.duration !== null && Math.abs(match.duration - song.duration) > 3
                      ? ' · Different duration'
                      : ''}
                  </small>
                </span>
                <Check size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
          {!busy && !matches.length && (
            <p className="lyric-command-empty">
              {queryTitle
                ? 'No matches. Try another title or artist, or paste lyrics below.'
                : 'Enter a song title to find lyrics.'}
            </p>
          )}
          {currentResult?.error && (
            <div className="lyric-command-retry">
              <ErrorMessage>{currentResult.error}</ErrorMessage>
              <Button kind="ghost" onClick={() => setAttempt((value) => value + 1)}>
                Retry search
              </Button>
            </div>
          )}
          <section className="lyric-command-preview" aria-labelledby={`${id}-preview-heading`}>
            <div className="lyric-command-preview-heading">
              <h3 id={`${id}-preview-heading`}>Lyric preview</h3>
              <Button
                kind="ghost"
                className="lyric-command-quiet"
                onClick={() => setEditingLyrics((value) => !value)}
              >
                {editingLyrics ? 'Done editing' : 'Edit lyrics'}
              </Button>
            </div>
            {selected && (
              <p className="lyric-command-version">
                {selected.title} · {selected.artist} · {durationLabel(selected.duration)}
                {hasTimedLyrics(selected) ? ' · Timed' : ''}
              </p>
            )}
            {/* While editing, the message's room is kept, so it never pushes the line being typed. */}
            <div className="lyric-command-problem">
              {editingLyrics && (
                <span className="error-text" aria-hidden="true">
                  {INSTRUCTION_ONLY}
                </span>
              )}
              <ErrorMessage>{problem}</ErrorMessage>
            </div>
            {editingLyrics ? (
              <Field label="Lyrics / outline">
                <textarea
                  maxLength={60_000}
                  rows={6}
                  value={raw}
                  onChange={(event) => {
                    setRaw(event.target.value);
                    setError('');
                  }}
                  placeholder="Paste lyrics here…"
                />
              </Field>
            ) : (
              <div
                className="lyric-command-text"
                role="region"
                aria-label="Selected lyrics"
                tabIndex={0}
              >
                {plainLyrics(raw) ||
                  (selected?.instrumental ? 'This recording is instrumental.' : 'No lyrics yet.')}
              </div>
            )}
          </section>
          {chart.content.sections.length > 0 && (
            <details className="lyric-command-options">
              <summary>Import options</summary>
              <label className="check-field">
                <input
                  type="checkbox"
                  className={checkboxStyles.checkbox}
                  checked={asCopy}
                  onChange={(event) => setAsCopy(event.target.checked)}
                />
                Import into a new arrangement
              </label>
            </details>
          )}
          <p className="lyric-command-notice">
            Lyrics from LRCLIB. Use material you have rights to.
          </p>
        </div>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

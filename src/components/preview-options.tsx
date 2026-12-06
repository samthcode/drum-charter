'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Headphones, RotateCcw, Search } from 'lucide-react';
import type { PreviewMatch, Song } from '@/lib/model';
import { previewParams } from '@/lib/preview-discovery';
import type { PreviewCandidate } from '@/lib/preview-matching';
import { api } from '@/lib/music-api';
import { Button, Busy, durationLabel, ErrorMessage, Field, PillSheet } from './ui';
import { PillHeroButton } from './pill-dock';

export function PreviewOptions({
  song,
  selected,
  seed,
  onChoose,
  onClose,
}: {
  song: Song;
  selected: PreviewMatch | null;
  seed: PreviewCandidate[] | null;
  onChoose: (match: PreviewMatch | null) => void;
  onClose: () => void;
}) {
  const [initialSeed] = useState(seed);
  const [title, setTitle] = useState(song.title),
    [artist, setArtist] = useState(song.artist);
  const [matches, setMatches] = useState<PreviewCandidate[]>(seed ?? []),
    [busy, setBusy] = useState(seed === null),
    [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const initialParams = JSON.stringify(previewParams(song));
  useEffect(() => {
    if (initialSeed !== null) return;
    const abort = new AbortController();
    controller.current = abort;
    api<PreviewCandidate[]>(JSON.parse(initialParams), abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setMatches(result);
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setError(error instanceof Error ? error.message : 'Previews unavailable.');
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [initialParams, initialSeed]);
  useEffect(() => () => controller.current?.abort(), []);
  async function search() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      const result = await api<PreviewCandidate[]>(
        previewParams(song, title, artist),
        abort.signal,
      );
      if (!abort.signal.aborted) setMatches(result);
    } catch (error) {
      if (!abort.signal.aborted)
        setError(error instanceof Error ? error.message : 'Previews unavailable.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  const choices: PreviewCandidate[] =
    selected && !matches.some((m) => m.id === selected.id) ? [selected, ...matches] : matches;
  return (
    <PillSheet
      title="Choose a song preview"
      subtitle="The best matching original recording is selected automatically. Choose another release if needed."
      size="tall"
      onClose={onClose}
      actions={
        <>
          {song.previewMatch && (
            <button
              type="button"
              className="pill-cell pill-vdiv"
              aria-label="Use automatic match"
              onClick={() => onChoose(null)}
            >
              <small aria-hidden="true">Reset</small>
              <strong>
                <RotateCcw size={13} aria-hidden="true" />
                <span>Auto match</span>
              </strong>
            </button>
          )}
          <span className="pill-sheet-context">{choices.length} recordings</span>
          <PillHeroButton
            type="submit"
            form="preview-options-search-form"
            aria-label="Search recordings"
            disabled={!title.trim()}
            aria-busy={busy}
          >
            <Search size={14} aria-hidden="true" />
            Search
          </PillHeroButton>
        </>
      }
    >
      <form
        id="preview-options-search-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
        className="preview-search-form"
      >
        <div className="field-grid">
          <Field label="Preview search title">
            <input
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="Preview search artist">
            <input maxLength={300} value={artist} onChange={(e) => setArtist(e.target.value)} />
          </Field>
        </div>
      </form>
      {busy && (
        <p role="status">
          <Busy>Finding preview recordings…</Busy>
        </p>
      )}
      {error && (
        <div className="button-row">
          <ErrorMessage>{error}</ErrorMessage>
          <Button kind="ghost" onClick={() => void search()} disabled={!title.trim() || busy}>
            Retry
          </Button>
        </div>
      )}
      {!busy && !error && choices.length === 0 && (
        <p className="callout">
          No original recording with an available preview was found. Try a shorter title and the
          primary artist. You can keep editing without audio.
        </p>
      )}
      <div className="preview-choices">
        {choices.map((match) => (
          <button
            key={match.id}
            type="button"
            className={`preview-choice ${selected?.id === match.id ? 'selected' : ''}`}
            aria-pressed={selected?.id === match.id}
            onClick={() => onChoose(match)}
          >
            <span>
              <strong>
                {match.title}
                {match.version && ` · ${match.version}`}
              </strong>
              <span>
                {match.artist} · {match.album} · {durationLabel(match.duration)} recording
              </span>
              {'matchReason' in match && match.matchReason && <small>{match.matchReason}</small>}
            </span>
            {selected?.id === match.id ? (
              <Check size={18} aria-hidden="true" />
            ) : (
              <Headphones size={18} aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
    </PillSheet>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import type { Chart, LyricSource, Song } from '@/lib/model';
import { attachLyricTiming, parseLyrics } from '@/lib/sectioning';
import { api } from './audio';
import { Button, Busy, durationLabel, ErrorMessage, Field, Modal } from './ui';
import checkboxStyles from './checkbox.module.css';

export type LyricsMatch = {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  instrumental: boolean;
  lyrics: string;
  timedLyrics: string;
};
export function SourceImport({
  chart,
  song,
  onClose,
  onImport,
}: {
  chart: Chart;
  song: Song;
  onClose: () => void;
  onImport: (source: LyricSource, asCopy: boolean, instrumental: boolean) => void;
}) {
  const [raw, setRaw] = useState(chart.source.raw),
    [matches, setMatches] = useState<LyricsMatch[] | null>(null),
    [selected, setSelected] = useState<LyricsMatch | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [permitted, setPermitted] = useState(false),
    [asCopy, setAsCopy] = useState(chart.reviewed),
    [timed, setTimed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function lookup() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      setMatches(
        await api<LyricsMatch[]>(
          { action: 'lyrics', title: song.title, artist: song.artist },
          controller.signal,
        ),
      );
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'Lyrics lookup failed.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function choose(match: LyricsMatch) {
    setSelected(match);
    setRaw(timed && match.timedLyrics ? match.timedLyrics : match.lyrics);
  }
  return (
    <Modal title="Add lyrics or an outline" onClose={onClose} wide>
      <div className="button-row between">
        <div>
          <strong>{song.title}</strong>
          <p className="muted small">
            {song.artist} · {durationLabel(song.duration)}
          </p>
        </div>
        <Button onClick={lookup} disabled={busy || !song.title}>
          {busy ? (
            <Busy />
          ) : (
            <>
              <Search size={16} />
              Find lyrics on LRCLIB
            </>
          )}
        </Button>
      </div>
      {matches && (
        <div className="lyrics-matches">
          {matches.length === 0 && (
            <p>No lyric matches. Paste your own text or create sections without lyrics.</p>
          )}
          {matches.map((match) => (
            <button
              key={match.id}
              className={`lyric-match ${selected?.id === match.id ? 'selected' : ''}`}
              onClick={() => choose(match)}
            >
              <strong>
                {match.title} — {match.artist}
              </strong>
              <span>
                {match.album} · {durationLabel(match.duration)}
                {match.instrumental ? ' · Instrumental' : ''}
                {song.duration !== null && Math.abs(match.duration - song.duration) > 3
                  ? ' · Duration differs—check version'
                  : ''}
              </span>
            </button>
          ))}
        </div>
      )}
      {selected?.timedLyrics && (
        <label className="check-field">
          <input
            type="checkbox"
            className={checkboxStyles.checkbox}
            checked={timed}
            onChange={(e) => {
              setTimed(e.target.checked);
              setRaw(e.target.checked ? selected.timedLyrics : selected.lyrics);
            }}
          />
          Use synchronized lyric text (timestamps are hints, not bar counts)
        </label>
      )}
      <Field
        label="Lyrics / outline"
        hint="Headings and blank lines help, but are not required. Source text is preserved separately from later section edits."
      >
        <textarea
          maxLength={60_000}
          rows={8}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={'Paste lyrics here, optionally with [Verse] or [Chorus] headings…'}
        />
      </Field>
      <label className="check-field">
        <input
          type="checkbox"
          className={checkboxStyles.checkbox}
          checked={permitted}
          onChange={(e) => setPermitted(e.target.checked)}
        />
        I wrote this text or have permission to use, save, and export it.
      </label>
      <p className="small muted">
        LRCLIB is a free lyrics API. Its availability does not itself grant rights in a song’s
        lyrics. Only import material you can use.
      </p>
      {chart.content.sections.length > 0 && (
        <>
          <label className="check-field">
            <input
              type="checkbox"
              className={checkboxStyles.checkbox}
              checked={asCopy}
              onChange={(e) => setAsCopy(e.target.checked)}
            />
            Import into a new variant, keeping this chart unchanged
          </label>
          {!asCopy && (
            <p className="warning-text">
              Importing replaces the lyrics on this chart. Chart lines stay until you build a chart
              from them. Saved versions and setlists remain unchanged.
            </p>
          )}
        </>
      )}
      <ErrorMessage>{error}</ErrorMessage>
      <div className="button-row end">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          kind="primary"
          disabled={!permitted || (!raw.trim() && !selected?.instrumental)}
          onClick={() => {
            try {
              const parsed = parseLyrics(raw, selected ? 'lrclib' : 'manual');
              const source = selected
                ? attachLyricTiming(parsed, selected.timedLyrics, selected.duration)
                : parsed;
              source.permitted = true;
              if (selected)
                source.attribution = `Lyrics: LRCLIB · ${selected.title} (${selected.id})`;
              onImport(source, asCopy, !!selected?.instrumental);
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Please check the lyrics.');
            }
          }}
        >
          Use these lyrics
          <ArrowRight size={16} />
        </Button>
      </div>
    </Modal>
  );
}

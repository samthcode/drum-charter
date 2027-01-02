'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { scoreName, type DrumSheet, type PlaysFrom } from '@/lib/drums';
import { firstPlace, inPlayOrder, placeNote, playsText } from '@/lib/score-placement';
import { withMuted } from '@/lib/playback/mix';
import { usePreferences } from './preferences';
import { Segmented } from './settings-controls';
import { Switch } from './ui';
import { useMix } from './use-mix';
import styles from './score-places.module.css';

const LAST_BAR = 9999;

/** The order to list a form's scores in. It is settled when the form opens, so no row moves
 * from under a finger as its bar changes. New scores go last. */
export function useListOrder(sheets: DrumSheet[]) {
  const [order] = useState(() => new Map(inPlayOrder(sheets).map((s, i) => [s.id, i])));
  const at = (sheet: DrumSheet) => order.get(sheet.id) ?? order.size;
  return sheets.toSorted((a, b) => at(a) - at(b));
}

/** One score in a form: what it is and when it plays, opening to everything about it. */
export function ScoreRow({
  sheet,
  sheets,
  meters,
  meta,
  restore,
  open,
  onToggle,
  children,
}: {
  sheet: DrumSheet;
  sheets: readonly DrumSheet[];
  /** The metre of each bar of the section. Null when its length is unknown, and left out where
   * scores have no place to play. */
  meters?: readonly string[] | null;
  meta: string;
  restore?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const trouble = (meters !== undefined && placeNote(sheet, sheets, meters)?.trouble) || undefined;
  /** Opening one score closes another, which may be above it. Keep this one under the finger. */
  function toggle({ currentTarget: head }: MouseEvent<HTMLButtonElement>) {
    const top = head.getBoundingClientRect().top;
    flushSync(onToggle);
    const body = head.closest('.pill-sheet-body');
    if (body) body.scrollTop += head.getBoundingClientRect().top - top;
  }
  return (
    <div className={styles.row} data-open={open || undefined}>
      <button type="button" className={styles.head} aria-expanded={open} onClick={toggle}>
        <span className={styles.name}>
          <strong>{scoreName(sheet)}</strong>
          <small>
            {meters !== undefined && (
              <>
                <b data-trouble={trouble}>
                  {playsText(sheet, meters?.length) ?? (meters ? 'Disabled' : 'Silent')}
                  {trouble && ', not heard'}
                </b>
                {!trouble && ' · '}
              </>
            )}
            {!trouble && meta}
          </small>
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {restore}
      {open && <div className={styles.body}>{children}</div>}
    </div>
  );
}

/** Whether a section's score plays with the chart, from which bar, and round again or once. */
export function PlaysWith({
  sheet,
  sheets,
  meters,
  previous,
  onChange,
}: {
  sheet: DrumSheet;
  sheets: readonly DrumSheet[];
  meters: readonly string[] | null;
  previous?: PlaysFrom;
  onChange: (playsFrom: PlaysFrom | undefined) => void;
}) {
  const { playsFrom } = sheet;
  const note = placeNote(sheet, sheets, meters);
  const mode = !playsFrom ? 'silent' : playsFrom.loop ? 'loop' : 'once';
  function setMode(next: 'silent' | 'once' | 'loop') {
    if (next === mode) return;
    const loop = next === 'loop';
    if (next === 'silent') onChange(undefined);
    else if (playsFrom) onChange({ ...playsFrom, loop, span: undefined });
    else if (previous)
      onChange(!!previous.loop === loop ? previous : { ...previous, loop, span: undefined });
    else
      onChange(
        firstPlace(
          sheet,
          sheets.filter((s) => s !== sheet),
          meters?.length ?? null,
          loop,
        ),
      );
  }
  const move = (bar: number) => bar !== playsFrom?.bar && onChange({ ...playsFrom, bar });
  return (
    <div className={styles.plays}>
      <div className={styles.mode}>
        <span id={`plays-${sheet.id}`} className={styles.label}>
          Play with the chart
        </span>
        <Segmented
          labelledBy={`plays-${sheet.id}`}
          value={mode}
          options={[
            { value: 'silent', label: meters ? 'Disabled' : 'Silent' },
            { value: 'once', label: 'Once' },
            { value: 'loop', label: 'Loop' },
          ]}
          onChange={setMode}
        />
      </div>
      {playsFrom && (
        <>
          <BarStepper bar={playsFrom.bar} name={scoreName(sheet)} onMove={move} />
          {note && (
            <p className={styles.note} data-trouble={note.trouble || undefined} role="status">
              {note.text}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function BarStepper({
  bar,
  name,
  onMove,
}: {
  bar: number;
  name: string;
  onMove: (bar: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const step = (next: number) => {
    setTyped(null);
    onMove(Math.max(1, Math.min(LAST_BAR, next)));
  };
  return (
    <div className={styles.stepper} role="group" aria-label={`Bar where ${name} starts`}>
      <span className={styles.label}>From bar</span>
      <button
        type="button"
        aria-label="One bar earlier"
        disabled={bar <= 1}
        onClick={() => step(bar - 1)}
      >
        <Minus size={17} aria-hidden="true" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label="Start bar"
        value={typed ?? bar}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
          setTyped(digits);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={() => {
          // Moving into range replaces this field with a clip. Wait for all digits.
          if (Number(typed)) onMove(Number(typed));
          setTyped(null);
        }}
      />
      <button
        type="button"
        aria-label="One bar later"
        disabled={bar >= LAST_BAR}
        onClick={() => step(bar + 1)}
      >
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Placing a score does nothing for the ear until Settings lets the chart play it, so offer
 * that here, or lets the song play it if its mix is its own. Once shown it stays, so turning it on
 * can be seen and taken back. */
export function PlayScoresSwitch({ songId }: { songId: string }) {
  const { prefs, setPref } = usePreferences();
  const { playback } = prefs;
  const { mix, own, change } = useMix({ kind: 'song', id: songId });
  const on = own ? !mix.muted.includes('drums') : playback.grooves;
  const [offered] = useState(!on);
  if (!offered) return null;
  return (
    <div className={styles.setting}>
      <span id="play-scores-here">
        {own ? 'Hear scores when playing this song' : 'Hear scores when playing charts'}
        <small>
          {own
            ? on
              ? 'Scores play at their bars'
              : 'Drums are muted in this song’s mixer'
            : on
              ? 'Scores play at their bars in every chart'
              : 'Off for every chart, so none are heard'}
        </small>
      </span>
      <Switch
        checked={on}
        aria-labelledby="play-scores-here"
        onChange={(grooves) =>
          own
            ? change(withMuted(mix, 'drums', !grooves, false))
            : setPref('playback', { ...playback, grooves })
        }
      />
    </div>
  );
}

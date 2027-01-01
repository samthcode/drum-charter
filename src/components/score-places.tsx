'use client';

import {
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { scoreName, type DrumSheet, type PlaysFrom } from '@/lib/drums';
import {
  firstPlace,
  inPlayOrder,
  placeNote,
  playsText,
  scoresByBar,
  type HeardBar,
} from '@/lib/score-placement';
import { withMuted } from '@/lib/playback/mix';
import { usePreferences } from './preferences';
import { Segmented } from './settings-controls';
import { Switch } from './ui';
import { useMix } from './use-mix';
import styles from './score-places.module.css';

/** Bars to a row, as drummers count phrases. */
const ROW = 8;
/** Past this the map would fill the sheet, so the bar is typed or stepped to instead. */
const MAP_BARS = 64;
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
                  {playsText(sheet, meters?.length) ?? 'Silent'}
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
      {open && <div className={styles.body}>{children}</div>}
    </div>
  );
}

/** Whether a section's score plays with the chart, from which bar, and round again or once. */
export function PlaysWith({
  sheet,
  sheets,
  meters,
  onChange,
}: {
  sheet: DrumSheet;
  sheets: readonly DrumSheet[];
  meters: readonly string[] | null;
  onChange: (playsFrom: PlaysFrom | undefined) => void;
}) {
  const { playsFrom } = sheet;
  const mapped = !!meters && meters.length <= MAP_BARS;
  const note = placeNote(sheet, sheets, meters);
  const mode = !playsFrom ? 'silent' : playsFrom.loop ? 'loop' : 'once';
  function setMode(next: 'silent' | 'once' | 'loop') {
    if (next === mode) return;
    const loop = next === 'loop';
    if (next === 'silent') onChange(undefined);
    else if (playsFrom) onChange({ bar: playsFrom.bar, ...(loop && { loop }) });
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
            { value: 'silent', label: 'Silent' },
            { value: 'once', label: 'Once' },
            { value: 'loop', label: 'Loop' },
          ]}
          onChange={setMode}
        />
      </div>
      {playsFrom && (
        <>
          {mapped ? (
            <BarMap
              sheet={sheet}
              bar={playsFrom.bar}
              heard={scoresByBar(sheets, meters)}
              onMove={move}
            />
          ) : (
            <BarStepper bar={playsFrom.bar} name={scoreName(sheet)} onMove={move} />
          )}
          <p className={styles.note} data-trouble={note?.trouble || undefined} role="status">
            {note?.text ??
              (mapped
                ? `${playsFrom.loop ? 'Loops' : 'Plays in'} ${playsText(sheet, meters.length)!.toLowerCase()}. Tap or drag to move the start.`
                : '')}
          </p>
        </>
      )}
    </div>
  );
}

/** Neighbouring bars that play the same score, broken where a row of the map ends. */
function blocks(heard: readonly (HeardBar | null)[]) {
  const found: { sheet: DrumSheet; from: number; bars: number; first: boolean; last: boolean }[] =
    [];
  heard.forEach((bar, i) => {
    const before = found.at(-1);
    const same = !!bar && i > 0 && heard[i - 1]?.sheet === bar.sheet;
    if (same && before && i % ROW) before.bars++;
    else if (bar) {
      if (same && before) before.last = false;
      found.push({ sheet: bar.sheet, from: i, bars: 1, first: !same, last: true });
    }
  });
  return found;
}

/** Every bar of the section, showing which score each one plays. Choosing a bar starts this
 * score there. */
function BarMap({
  sheet,
  bar,
  heard,
  onMove,
}: {
  sheet: DrumSheet;
  bar: number;
  heard: readonly (HeardBar | null)[];
  onMove: (bar: number) => void;
}) {
  const map = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const name = scoreName(sheet);

  function barAt({ clientX, clientY }: PointerEvent) {
    const box = map.current!.getBoundingClientRect();
    const rows = Math.ceil(heard.length / ROW);
    const within = (value: number, count: number) =>
      Math.max(0, Math.min(count - 1, Math.floor(value * count)));
    const column = within((clientX - box.left) / box.width, ROW);
    const row = within((clientY - box.top) / box.height, rows);
    return Math.min(heard.length, row * ROW + column + 1);
  }
  function onPointerMove(event: PointerEvent) {
    const start = press.current;
    if (!start) return;
    if (!start.dragging) {
      if (Math.abs(event.clientX - start.x) < 6) return;
      start.dragging = true;
      map.current!.setPointerCapture(event.pointerId);
    }
    onMove(barAt(event));
  }
  function onKeyDown(event: KeyboardEvent) {
    // Left and right belong to the radio buttons themselves.
    const from = Math.min(bar, heard.length);
    const to = {
      ArrowUp: from - ROW,
      ArrowDown: from + ROW,
      Home: 1,
      End: heard.length,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (to < 1 || to > heard.length) return;
    onMove(to);
    map.current!.querySelectorAll('input')[to - 1].focus();
  }
  return (
    <div
      ref={map}
      className={styles.map}
      data-shared={heard.some((other) => other && other.sheet !== sheet) || undefined}
      role="radiogroup"
      aria-label={`Bar where ${name} starts`}
      onPointerDown={(event) => {
        if (event.isPrimary && event.button === 0)
          press.current = { x: event.clientX, y: event.clientY, dragging: false };
      }}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        // The click that follows still has to know that this was a drag.
        const ended = press.current;
        setTimeout(() => {
          if (press.current === ended) press.current = null;
        });
      }}
      onPointerCancel={() => (press.current = null)}
      onClickCapture={(event) => {
        if (press.current?.dragging) event.preventDefault();
      }}
      onKeyDown={onKeyDown}
    >
      {blocks(heard).map((block) => (
        <span
          key={block.from}
          className={styles.block}
          data-own={block.sheet === sheet || undefined}
          data-first={block.first || undefined}
          data-last={block.last || undefined}
          style={place(block.from, block.bars)}
          aria-hidden="true"
        >
          {block.sheet !== sheet && block.first && block.bars > 1 && scoreName(block.sheet)}
        </span>
      ))}
      {heard.map((playing, i) => (
        <label
          key={i}
          className={styles.bar}
          data-own={playing?.sheet === sheet || undefined}
          style={place(i, 1)}
        >
          <input
            type="radio"
            name={`starts-${sheet.id}`}
            checked={bar === i + 1}
            onChange={() => onMove(i + 1)}
            aria-label={
              playing && playing.sheet !== sheet
                ? `Bar ${i + 1}, plays ${scoreName(playing.sheet)}`
                : `Bar ${i + 1}`
            }
          />
          <span aria-hidden="true">{i + 1}</span>
        </label>
      ))}
    </div>
  );
}
const place = (from: number, bars: number) => ({
  gridRow: Math.floor(from / ROW) + 1,
  gridColumn: `${(from % ROW) + 1} / span ${bars}`,
});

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
          if (Number(digits)) onMove(Number(digits));
        }}
        onBlur={() => setTyped(null)}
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

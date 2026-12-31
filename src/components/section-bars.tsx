'use client';

import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ChartSpline, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { scoreName, type SheetsDraft } from '@/lib/drums';
import { playedTempo } from '@/lib/playback/chart-tempo';
import { scoresByBar, placeNote } from '@/lib/score-placement';
import { editBar, sectionBarsLayout, setBarMeter } from '@/lib/section-bars';
import { buildSectionRuns } from '@/lib/section-tempo';
import { meterRelation } from '@/lib/section-meter';
import type { Tempo } from '@/lib/tempo-unit';
import type { SectionChange } from '@/lib/model-core';
import { BarStrip } from './bar-strip';
import { barTempo } from './bar-tempo';
import { MeterPicker, RelationChoice } from './section-meter';
import { SheetAttachments, type PendingDiscardController } from './sheet-music';
import styles from './section-bars.module.css';

export type BarTool = 'score' | 'meter' | 'note' | 'tempo';

export function SectionBars({
  selection,
  setSelection,
  tool,
  setTool,
  label,
  sectionId,
  count,
  stepper,
  start,
  changes,
  stated,
  onStart,
  onChange,
  music,
  onMusic,
  discard,
}: {
  selection: number;
  setSelection: (bar: number) => void;
  tool: BarTool | null;
  setTool: (next: BarTool | null) => void;
  label: string;
  sectionId: string;
  count: number | null;
  stepper: ReactNode;
  start: Tempo;
  stated: boolean;
  changes: SectionChange[];
  onStart: (value: number | null) => void;
  onChange: (next: SectionChange[]) => void;
  music: SheetsDraft;
  onMusic: Dispatch<SetStateAction<SheetsDraft>>;
  discard: PendingDiscardController;
}) {
  const [only, setOnly] = useState(true);
  const [loop, setLoop] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [meterBase, setMeterBase] = useState<SectionChange[]>();

  const [error, setError] = useState('');
  const layout = useMemo(
    () => sectionBarsLayout(start, changes, count ?? 0),
    [start, changes, count],
  );
  const { bars, total, timed } = layout;
  const meters = useMemo(() => bars.map((b) => b.meter), [bars]);
  const { sheets } = music;
  const heard = useMemo(
    () => scoresByBar(sheets, meters).map((h) => h?.sheet ?? null),
    [sheets, meters],
  );
  const bar = Math.min(selection, count ?? 1);
  const [editingBar, setEditingBar] = useState(bar);
  if (bar !== editingBar) {
    setEditingBar(bar);
    setMeterBase(undefined);
    setOnly(true);
    setPlacing(false);
    setLoop(false);
  }
  const current = bars[bar - 1];
  const header = (
    <div className={styles.header}>
      <div>
        <strong>{label}</strong>
        <span>
          Bars &amp; timing{count ? (timed ? ' · ' + total.toFixed(1) + ' s' : ' · BPM unset') : ''}
        </span>
      </div>
      {stepper}
    </div>
  );
  if (!count)
    return (
      <div className={styles.inspector}>
        {header}
        <p className="muted">Enter a bar count to show the strip.</p>
      </div>
    );
  const change = changes.find((c) => c.bar === bar);
  const sheet = heard[bar - 1];
  const score =
    sheet?.playsFrom?.bar === bar
      ? sheet
      : (sheets.findLast((s) => s.playsFrom?.bar === bar) ?? sheet);
  const adding = placing || !score;
  const note = tool === 'score' && score && placeNote(score, sheets, meters);
  const limit = changes.length >= 100 && !change;
  const before = buildSectionRuns(
    start,
    changes.filter((c) => c.bar < bar),
    count,
  ).end;
  function update(next: SectionChange[]) {
    if (next.length > 100) {
      setError('This edit needs more than 100 changes. Remove a change first.');
      return;
    }
    setError('');
    onChange(next);
  }
  function open(next: BarTool | null) {
    setTool(next);
    setOnly(true);
    setMeterBase(undefined);
    setPlacing(false);
    setLoop(false);
    setError('');
  }
  function select(next: number, score = false) {
    if (next === selection && !score) return;
    setSelection(next);
    setError('');
    if (score) open('score');
  }
  function place(id: string, from?: number, repeat = false) {
    onMusic((draft) => ({
      ...draft,
      sheets: draft.sheets.map((s) =>
        s.id === id ? { ...s, playsFrom: from ? { bar: from, loop: repeat } : undefined } : s,
      ),
      defaulted: draft.defaulted?.filter((key) => key !== id),
    }));
    setPlacing(false);
  }
  const tempo =
    tool === 'tempo'
      ? barTempo({ bars, bar, start, changes, onChange: update, onStart, onSelect: select, stated })
      : null;
  const row = (key: BarTool, title: string, value: string) => (
    <button type="button" className={styles.property} onClick={() => open(key)}>
      {title}
      <span>{value}</span>
      <ChevronRight size={15} />
    </button>
  );
  const choices = (a: string, b: string, second: boolean, onPick: (next: boolean) => void) => (
    <div className={styles.choice}>
      <button type="button" aria-pressed={!second} onClick={() => onPick(false)}>
        {a}
      </button>
      <button type="button" aria-pressed={second} onClick={() => onPick(true)}>
        {b}
      </button>
    </div>
  );
  return (
    <div className={styles.inspector}>
      {header}
      <BarStrip
        {...layout}
        heard={heard}
        sheets={sheets}
        selected={bar - 1}
        onSelect={(index, score) => select(index + 1, score)}
        handles={tempo?.handles}
        changes={changes}
      />
      <div className={styles.toolbar}>
        <button
          type="button"
          disabled={!tool}
          onClick={() => open(null)}
          aria-label={tool ? 'Back to bar ' + bar : undefined}
        >
          {tool && <ChevronLeft size={17} />}Bar {bar}
          {current.seconds !== null && <small>{current.seconds.toFixed(2)} s</small>}
        </button>
        <button
          type="button"
          aria-pressed={tool === 'tempo'}
          onClick={() => open(tempo ? null : 'tempo')}
        >
          <ChartSpline size={17} />
          Tempo
        </button>
      </div>
      <div className={styles.panel}>
        {!tool && (
          <>
            {row('score', 'Score', sheet ? scoreName(sheet) : score ? 'Not heard' : '＋ Add score')}
            {row('meter', 'Time signature', current.meter)}
            {row('note', 'Bar note', change?.note || 'Add note')}
          </>
        )}
        {tool === 'meter' && (
          <>
            <MeterPicker
              key={bar}
              label={'Time signature at bar ' + bar}
              value={current.meter}
              onChange={(meter) => {
                const original = meterBase ?? changes;
                setMeterBase(original);
                update(setBarMeter(start, original, count, bar, meter, only));
              }}
            />
            {choices('This bar', 'From here', !only, (from) => {
              setOnly(!from);
              if (meterBase)
                update(setBarMeter(start, meterBase, count, bar, current.meter, !from));
            })}
            {change?.meter && (
              <button
                type="button"
                className={styles.inherit}
                onClick={() => {
                  setMeterBase(undefined);
                  update(setBarMeter(start, changes, count, bar, before.meter, false));
                }}
              >
                Inherit · {before.meter}
              </button>
            )}
            {!change?.bpm && !(only && changes.some((c) => c.bar === bar + 1 && c.toBar)) && (
              <RelationChoice
                before={before}
                meter={current.meter}
                value={meterRelation(before, current.meter, change?.tempoUnit)}
                onChange={(relation) =>
                  update(
                    setBarMeter(
                      start,
                      meterBase ?? changes,
                      count,
                      bar,
                      current.meter,
                      only,
                      relation,
                    ),
                  )
                }
              />
            )}
          </>
        )}
        {tool === 'note' && (
          <label className={styles.note}>
            Note at bar {bar}
            <textarea
              key={bar}
              rows={3}
              maxLength={1000}
              placeholder="e.g. Half-time feel"
              disabled={limit}
              value={change?.note ?? ''}
              onChange={(e) => update(editBar(changes, bar, { note: e.target.value }))}
            />
          </label>
        )}
        {tempo?.controls}
        {tool === 'score' && (
          <>
            {score && !adding ? (
              <>
                <div className={styles.row}>
                  <strong className={styles.title}>{scoreName(score)}</strong>
                  <button type="button" className={styles.action} onClick={() => setPlacing(true)}>
                    <Plus size={15} />
                    Add score
                  </button>
                  <button
                    type="button"
                    className={styles.round}
                    aria-label={'Unplace ' + scoreName(score)}
                    title="Leave attached without playing"
                    onClick={() => place(score.id)}
                  >
                    <X size={16} />
                  </button>
                </div>
                <span className="muted">From bar {score.playsFrom!.bar}</span>
                {choices('Once', 'Loop', !!score.playsFrom?.loop, (repeat) =>
                  place(score.id, score.playsFrom!.bar, repeat),
                )}
                {note && <span role="status">{note.text}</span>}
              </>
            ) : (
              <>
                {choices('Once', 'Loop', loop, setLoop)}
                {sheets.some((s) => !s.playsFrom) && (
                  <select
                    aria-label="Place attached score"
                    value=""
                    onChange={(e) => place(e.target.value, bar, loop)}
                  >
                    <option value="" disabled>
                      Place attached score
                    </option>
                    {sheets
                      .filter((s) => !s.playsFrom)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {scoreName(s)}
                        </option>
                      ))}
                  </select>
                )}
              </>
            )}
            <div hidden={!adding && !discard.pending}>
              <SheetAttachments
                draft={music}
                onChange={(fn) => {
                  onMusic(fn);
                  setPlacing(false);
                }}
                label={label}
                target={{ kind: 'section', sectionId }}
                meter={current.meter}
                tempo={playedTempo(current)}
                meters={meters}
                place={{ bar, loop }}
                discard={discard}
              />
            </div>
          </>
        )}
        {(error || (limit && tool && tool !== 'score')) && (
          <span role="status">
            {error || '100 changes reached. Remove a change to add another.'}
          </span>
        )}
      </div>
    </div>
  );
}

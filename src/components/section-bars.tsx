'use client';

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { ChartSpline, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { scoreName, type SheetsDraft } from '@/lib/drums';
import { playedTempo } from '@/lib/playback/chart-tempo';
import { scoresByBar, placeNote } from '@/lib/score-placement';
import { barBpm, editBar, sectionBarsLayout, setBarMeter } from '@/lib/section-bars';
import { buildSectionRuns } from '@/lib/section-tempo';
import { meterRelation } from '@/lib/section-meter';
import { tempoText, type Tempo } from '@/lib/tempo-unit';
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
  const inspector = useRef<HTMLDivElement>(null);
  // After a one-shot action removes the focused button, retain a keyboard
  // anchor inside the active inspector. Leave every surviving control alone.
  useLayoutEffect(() => {
    if (!tool || !inspector.current?.closest('dialog[open]')) return;
    const restore = () => {
      if (document.activeElement === document.body)
        inspector.current
          ?.querySelector<HTMLElement>('[data-back]')
          ?.focus({ preventScroll: true });
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  });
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
        <div className={styles.empty}>Enter a bar count to show the strip.</div>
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
    const focus = next ? '[data-back]' : '[data-tool="' + tool + '"]';
    requestAnimationFrame(() =>
      inspector.current?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }),
    );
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
      ? barTempo({
          bars,
          bar,
          start,
          changes,
          onChange: update,
          onStart,
          onSelect: setSelection,
          stated,
        })
      : null;
  const row = (key: BarTool, title: string, value: string) => (
    <button type="button" data-tool={key} className={styles.property} onClick={() => open(key)}>
      {title}
      <span>{value}</span>
      <ChevronRight size={15} />
    </button>
  );
  // Playback carries the notes or the beat into a ramp according to both
  // metres. A 4/4 ↔ 12/8 boundary can change that reading even for one bar.
  const rampNext = only && bar < count && changes.some((c) => c.bar === bar + 1 && c.toBar);
  const priorRampStart =
    rampNext && meterBase ? sectionBarsLayout(start, meterBase, count).bars[bar] : undefined;
  const relation = meterRelation(before, current.meter, change?.tempoUnit);
  const choices = (
    a: string,
    b: string,
    second: boolean,
    onPick: (next: boolean) => void,
    extra?: ReactNode,
  ) => (
    <div className={styles.choice}>
      <button type="button" aria-pressed={!second} onClick={() => onPick(false)}>
        {a}
      </button>
      <button type="button" aria-pressed={second} onClick={() => onPick(true)}>
        {b}
      </button>
      {extra}
    </div>
  );
  return (
    <div ref={inspector} className={styles.inspector}>
      {header}
      <BarStrip
        {...layout}
        tool={tool}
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
          data-back=""
          disabled={!tool}
          onClick={() => open(null)}
          aria-label={tool ? 'Back to bar ' + bar : undefined}
        >
          {tool && <ChevronLeft size={17} />}Bar {bar}
          {current.seconds !== null && (
            <small>
              {current.seconds.toFixed(2)} s · {tempoText({ ...current, bpm: barBpm(current.bpm) })}
            </small>
          )}
        </button>
        <button
          type="button"
          data-tool="tempo"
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
                update(
                  setBarMeter(
                    start,
                    original,
                    count,
                    bar,
                    meter,
                    only,
                    meter === current.meter ? relation : undefined,
                  ),
                );
              }}
            />
            {choices(
              'This bar',
              'From here',
              !only,
              (from) => {
                setOnly(!from);
                if (meterBase)
                  update(setBarMeter(start, meterBase, count, bar, current.meter, !from, relation));
              },
              change?.meter && (
                <button
                  type="button"
                  aria-label={'Inherit · ' + before.meter}
                  title={'Inherit · ' + before.meter}
                  onClick={() => {
                    setMeterBase(undefined);
                    update(setBarMeter(start, changes, count, bar, before.meter, false));
                  }}
                >
                  Inherit
                </button>
              ),
            )}
            {priorRampStart && priorRampStart.bpm !== bars[bar].bpm && (
              <span role="status">
                The ramp at bar {bar + 1} now starts at {tempoText(bars[bar])} (was{' '}
                {tempoText(priorRampStart)}).
              </span>
            )}
            {!change?.bpm && !rampNext && (
              <RelationChoice
                before={before}
                meter={current.meter}
                value={relation}
                onChange={(relation) => {
                  const original = meterBase ?? changes;
                  setMeterBase(original);
                  update(setBarMeter(start, original, count, bar, current.meter, only, relation));
                }}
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
            <SheetAttachments
              showTools={adding}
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

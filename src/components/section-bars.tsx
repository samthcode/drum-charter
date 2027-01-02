'use client';

import { useLayoutEffect, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ChartSpline, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { scoreName, type DrumSheet, type PlaysFrom, type SheetsDraft } from '@/lib/drums';
import { prefersReducedMotion } from '@/lib/motion';
import { playedTempo } from '@/lib/playback/chart-tempo';
import { scoresByBar, placeNote, playsText } from '@/lib/score-placement';
import {
  addTempoPoint,
  barChange,
  barTempoReading,
  editBar,
  sectionBarsLayout,
  setBarMeter,
} from '@/lib/section-bars';
import { buildSectionRuns } from '@/lib/section-tempo';
import { meterRelation } from '@/lib/section-meter';
import { tempoText, type Tempo } from '@/lib/tempo-unit';
import type { SectionChange } from '@/lib/model-core';
import { BarStrip } from './bar-strip';
import { barTempo } from './bar-tempo';
import { MeterPicker, RelationChoice } from './section-meter';
import type { AddScoreAt } from './sheet-music';
import styles from './section-bars.module.css';

export type BarTool = 'score' | 'meter' | 'note' | 'tempo';

export function SectionBars({
  selection,
  setSelection,
  tool,
  setTool,
  count,
  start,
  changes,
  stated,
  onStart,
  onChange,
  music,
  place,
  onAdd,
  scoreActions,
  picked,
  setPicked,
}: {
  selection: number;
  setSelection: (bar: number) => void;
  tool: BarTool | null;
  setTool: (next: BarTool | null) => void;
  count: number;
  start: Tempo;
  stated: boolean;
  changes: SectionChange[];
  onStart: (value: number | null) => void;
  onChange: (next: SectionChange[]) => void;
  music: SheetsDraft;
  place: (id: string, playsFrom?: PlaysFrom) => void;
  onAdd: AddScoreAt;
  scoreActions: (score: DrumSheet) => ReactNode;
  picked?: string;
  setPicked: (id?: string) => void;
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
  const [revealTarget, setRevealTarget] = useState(0);
  const [only, setOnly] = useState(true);
  const [meterBase, setMeterBase] = useState<SectionChange[]>();

  const [error, setError] = useState('');
  const layout = useMemo(() => sectionBarsLayout(start, changes, count), [start, changes, count]);
  const { bars } = layout;
  const meters = useMemo(() => bars.map((b) => b.meter), [bars]);
  const { sheets } = music;
  const heard = useMemo(
    () => scoresByBar(sheets, meters).map((h) => h?.sheet ?? null),
    [sheets, meters],
  );
  const bar = Math.min(selection, count);
  const [editingBar, setEditingBar] = useState(bar);
  if (bar !== editingBar) {
    setEditingBar(bar);
    setMeterBase(undefined);
    setOnly(true);
  }
  const current = bars[bar - 1];
  const change = barChange(changes, bar, 'meter');
  const barNote = barChange(changes, bar, 'note')?.note;
  const sheet = heard[bar - 1];
  const score =
    sheets.find((s) => s.id === picked && s.playsFrom && s.playsFrom.bar <= count) ??
    (sheet?.playsFrom?.bar === bar
      ? sheet
      : (sheets.findLast((s) => s.playsFrom?.bar === bar) ?? sheet));
  // Clicking outside the clip and its controls clears selection, even above or below
  // the strip. Do this on click so a swipe to pan or a drag release never dismisses it.
  useEffect(() => {
    const dialog = inspector.current?.closest('dialog');
    if (!dialog || tool !== 'score') return;
    let origin: number | undefined;
    function start(event: PointerEvent) {
      origin = event.clientX;
    }
    function outside(event: MouseEvent) {
      if (event.detail && origin !== undefined && Math.abs(event.clientX - origin) > 4) return;
      const target = event.target as Element;
      if (
        target.closest(
          '[data-score-clip], [data-score-controls], [data-bar-overview], [data-back], [data-tool], dialog',
        ) !== dialog
      )
        return;
      // Collapsing the inspector above a field must leave that field under the pointer.
      const body = target.closest('.pill-sheet-body');
      const top = target.getBoundingClientRect().top;
      flushSync(() => {
        setTool(null);
        setPicked(undefined);
      });
      if (body && target.isConnected) body.scrollTop += target.getBoundingClientRect().top - top;
    }
    dialog.addEventListener('pointerdown', start, true);
    dialog.addEventListener('click', outside, true);
    return () => {
      dialog.removeEventListener('pointerdown', start, true);
      dialog.removeEventListener('click', outside, true);
    };
  }, [tool, setTool, setPicked]);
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
  // Move only the sheet, and only when entering a tool or placing a score.
  // Leave the strip and the user's reading position alone while editing.
  function revealTool() {
    requestAnimationFrame(() => {
      const node = inspector.current;
      const body = node?.closest<HTMLElement>('.pill-sheet-body');
      if (!node || !body) return;
      body.scrollBy({
        top: node.getBoundingClientRect().top - body.getBoundingClientRect().top - 6,
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
      });
    });
  }
  function open(next: BarTool | null, clipId?: string) {
    if (next && !clipId) revealTool();
    setTool(next);
    const focus = next ? '[data-back]' : '[data-tool="' + (tool ?? 'score') + '"]';
    // Keep the selected clip under the finger. Tab reaches its handles next.
    if (!clipId)
      requestAnimationFrame(() =>
        inspector.current?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }),
      );
    setOnly(true);
    setMeterBase(undefined);
    setPicked(next === 'score' ? (clipId ?? score?.id) : undefined);
    setError('');
  }
  function add() {
    onAdd({
      bar,
      meter: current.meter,
      tempo: playedTempo(current),
      onPlaced(id) {
        setTool('score');
        setPicked(id);
        revealTool();
      },
    });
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
          onRevealTarget: () => setRevealTarget((n) => n + 1),
          stated,
        })
      : null;
  const row = (key: BarTool, title: string, value: string) => (
    <button
      type="button"
      data-tool={key}
      className={styles.property}
      onClick={() => (key === 'score' && !score ? add() : open(key))}
    >
      {title}
      <span>{value}</span>
      <ChevronRight size={15} />
    </button>
  );
  // Playback carries the notes or the beat into a ramp according to both
  // metres. A 4/4 ↔ 12/8 boundary can change that reading even for one bar.
  const rampNext = bar < count && changes.some((c) => c.bar === bar + 1 && c.toBar);
  const priorRampStart =
    rampNext && meterBase ? sectionBarsLayout(start, meterBase, count).bars[bar] : undefined;
  const relation = meterRelation(before, current.meter, change?.tempoUnit);
  const chooseMeter = (meter: string, picked = meter === current.meter ? relation : undefined) => {
    const original = meterBase ?? changes;
    setMeterBase(original);
    update(setBarMeter(start, original, count, bar, meter, only, picked));
  };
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
    <div
      ref={inspector}
      className={styles.inspector}
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          tool !== 'score'
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        open(null);
      }}
    >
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
              {current.seconds.toFixed(2)} s · {tempoText(barTempoReading(current))}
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
      <BarStrip
        {...layout}
        tool={tool}
        heard={heard}
        meters={meters}
        sheets={sheets}
        selected={bar - 1}
        selectedScore={tool === 'score' ? score?.id : undefined}
        onToggle={(item, action) => {
          const placement = item.playsFrom!;
          if (action === 'mute') {
            place(item.id, { ...placement, muted: !placement.muted || undefined });
          } else {
            place(item.id);
            if (tool === 'score' && score?.id === item.id) open(null);
          }
        }}
        onPlace={(id, placement, index) => {
          place(id, placement);
          setPicked(id);
          setSelection(index + 1);
          setTool('score');
          setError('');
        }}
        onSelect={(index, id) => {
          setSelection(index + 1);
          setError('');
          if (id) open('score', id);
          else if (tool === 'score') {
            setTool(null);
            setPicked(undefined);
          }
        }}
        handles={tempo?.handles}
        onPoint={(at) => {
          const added = addTempoPoint(start, changes, bars, at);
          if (!added) {
            setSelection(at);
            return;
          }
          update(added.changes);
          if (added.changes.length <= 100) setSelection(added.selected);
        }}
        revealTarget={revealTarget}
        changes={changes}
      />
      <div className={styles.panel} data-score-controls={tool === 'score' || undefined}>
        {!tool && (
          <>
            {row('score', 'Score', sheet ? scoreName(sheet) : score ? 'Not heard' : '＋ Add score')}
            {row('meter', 'Time signature', current.meter)}
            {row('note', 'Bar note', barNote || 'Add note')}
          </>
        )}
        {tool === 'meter' && (
          <>
            <MeterPicker
              key={bar}
              label={'Time signature at bar ' + bar}
              value={current.meter}
              onChange={chooseMeter}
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
                  onClick={() => chooseMeter(before.meter)}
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
            {!change?.bpm && !(only && rampNext) && (
              <RelationChoice
                before={before}
                meter={current.meter}
                value={relation}
                onChange={(picked) => chooseMeter(current.meter, picked)}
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
              value={barNote ?? ''}
              onChange={(e) => update(editBar(changes, bar, { note: e.target.value }))}
            />
          </label>
        )}
        {tempo?.controls}
        {tool === 'score' && (
          <>
            {score ? (
              <>
                <div className={styles.row}>
                  <strong className={styles.title}>{scoreName(score)}</strong>
                  <button type="button" data-add-score="" className={styles.action} onClick={add}>
                    <Plus size={15} />
                    Add score
                  </button>
                </div>
                <span className="muted" aria-live="polite">
                  {playsText(score, count)}
                  {score.playsFrom?.muted && ' · Muted'}
                </span>
                {choices('Once', 'Loop', !!score.playsFrom?.loop, (repeat) => {
                  if (repeat !== !!score.playsFrom?.loop)
                    place(score.id, { ...score.playsFrom!, loop: repeat, span: undefined });
                })}
                {note && !score.playsFrom?.muted && <span role="status">{note.text}</span>}
                {scoreActions(score)}
              </>
            ) : (
              <button type="button" data-add-score="" className={styles.action} onClick={add}>
                <Plus size={15} /> Add score
              </button>
            )}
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

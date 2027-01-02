'use client';

import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  ChevronLeft,
  Combine,
  CopyPlus,
  Minus,
  PenLine,
  Plus,
  Redo2,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  Unlink,
  X,
} from 'lucide-react';
import type { Range } from '@/lib/drum-clipboard';
import {
  capitalise,
  endingEnd,
  jumpText,
  movePass,
  MULTI_BAR_REST_MAX,
  passageAt,
  passesText,
  restAt,
  withPlays,
  type DrumSheet,
  type Jump,
  type MultiBarRest,
  type Passage,
} from '@/lib/drums';
import { resizeMultiBarRest, REST_QUICK_COUNTS, writeOutMultiBarRest } from '@/lib/score-rests';
import {
  addBlank,
  addSign,
  changePassage,
  copyEnding,
  deleteBars,
  dropEnding,
  heardBars,
  keepWritten,
  linksIn,
  makeEnding,
  makeSign,
  repeatBars,
  settleRepeat,
  toggleJump,
  writeOutBars,
  type RepeatPlan,
} from '@/lib/score-repeats';
import { nameSelection, repeatSelection, type Outcome } from '@/lib/score-selection';
import { symbols } from './music-symbols';
import { PillHeroButton } from './pill-dock';
import { EditorPlayButton, EditorTransport, type useEditorPlayer } from './score-editor-player';
import { ScoreLanes } from './score-lanes';
import { ignoreDoubleTap, PillSheet } from './ui';
import editor from './drum-editor.module.css';
import styles from './score-repeats.module.css';

/** More times through than this would not fit as buttons, or be worth reading out. */
const PASSES_MAX = 8;
/** As many letters as two lines have room for beside the number of plays on a phone. */
const NOTE_MAX = 54;
type Level = 'tools' | 'repeat' | 'ending' | 'signs' | 'rest';

/** Every kind of repeat in a score, on the score itself. It works on the editor's own draft and
 * selection, so its changes are undone there too. */
export function ScoreRepeats({
  sheet,
  name,
  bars,
  notice,
  player,
  canUndo,
  canRedo,
  onOpen,
  onSelect,
  onClearNotice,
  onApply,
  onUndo,
  onPlay,
  onOptions,
  close,
}: {
  sheet: DrumSheet;
  name: string;
  /** The selected bars. */
  bars: Range | undefined;
  /** What the last change cost, or why it could not be made. */
  notice: string;
  player: ReturnType<typeof useEditorPlayer>;
  canUndo: boolean;
  canRedo: boolean;
  /** Select the bars to start from. By then the sheet has copied the editor to fade it out, so that
   * never shows there. */
  onOpen: () => void;
  onSelect: (next: Range | undefined) => void;
  onClearNotice: () => void;
  onApply: (outcome: Outcome) => void;
  onUndo: (redo: boolean) => void;
  onPlay: () => void;
  onOptions: () => void;
  close: () => void;
}) {
  const start = useEffectEvent(onOpen);
  // Before anything can be pressed. The sheet's own layout effect, which copies, runs first.
  useLayoutEffect(() => start(), []);
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<{ at: string; level: Level }>();
  const shelf = useRef<HTMLDivElement>(null);
  const restInput = useRef<HTMLInputElement>(null);
  const skipRestBlur = useRef(false);
  const holdRestFocus = (e: React.MouseEvent) => e.preventDefault();
  function runRestAction(fn: () => void) {
    skipRestBlur.current = true;
    if (document.activeElement === restInput.current) restInput.current?.blur();
    skipRestBlur.current = false;
    fn();
  }
  const within = bars && passageAt(sheet, bars[0]);
  const passage = within?.start === bars?.[0] && within?.end === bars?.[1] ? within : undefined;
  const ending =
    (bars &&
      within?.endings?.findIndex(
        (e, i) => e.bar === bars[0] && endingEnd(within, i) === bars[1],
      )) ??
    -1;
  const foundRest = bars && restAt(sheet, bars[0]);
  const rest =
    foundRest && foundRest.bar === bars?.[0] && foundRest.bar + foundRest.bars - 1 === bars?.[1]
      ? foundRest
      : undefined;
  // A repeat, ending or multi-bar rest that is selected shows its own settings, until its bars are asked for.
  const at = bars ? `${bars}` : '';
  // They are left for good when the selection moves, or an edit could open them for other bars.
  if (chosen && chosen.at !== at) setChosen(undefined);
  const level =
    chosen && chosen.at === at
      ? chosen.level
      : passage
        ? 'repeat'
        : ending >= 0
          ? 'ending'
          : rest
            ? 'rest'
            : 'tools';
  function setLevel(level: Level) {
    // What it says is about the controls being left.
    onClearNotice();
    setChosen({ at, level });
  }
  const shown = `${level}${at ? '' : ' none'}`;
  const was = useRef(shown);
  /** When something in the shelf was last pressed. */
  const pressed = useRef(-Infinity);
  useEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    // Other buttons are now under a finger that pressed one here. Undo, tapped fast, stays put.
    if (performance.now() - pressed.current < 100) ignoreDoubleTap();
    if (document.activeElement === document.body || !document.activeElement)
      (
        shelf.current!.querySelector('button') ??
        shelf.current!.closest('dialog')!.querySelector<HTMLElement>('[data-bar][tabindex="0"]')
      )?.focus({ preventScroll: true });
  }, [shown]);

  function undo(redo: boolean) {
    pressed.current = -Infinity;
    onUndo(redo);
  }
  /** Why the last change was refused, and how many were in a row. Each one flashes its reason. */
  const [refused, setRefused] = useState({ why: '', times: 0 });
  function apply(outcome: Outcome) {
    const why = 'error' in outcome ? outcome.error : '';
    setRefused({ why, times: why ? refused.times + 1 : 0 });
    onApply(outcome);
  }
  const run = (plan: RepeatPlan) => {
    setChosen(undefined);
    apply(settleRepeat(sheet, plan));
  };
  const selection = bars && ({ kind: 'bars', from: bars[0], to: bars[1] } as const);
  /** Change the score and stay at the same settings, with the same bars. */
  const write = (plan: RepeatPlan) =>
    apply(settleRepeat(sheet, 'error' in plan ? plan : { ...plan, selection: selection! }));

  const plays =
    passage?.endings && passage.plays <= PASSES_MAX && `Plays ${heardBars(sheet, passage)}`;
  const named = selection ? nameSelection(sheet, selection) : '';
  const head = named && capitalise(named);
  const row = (title: ReactNode, note: ReactNode, end: ReactNode, back = true) => (
    <div className={styles.name}>
      {back && (
        <button
          type="button"
          className={styles.icon}
          aria-label="All actions for these bars"
          onClick={() => setLevel('tools')}
        >
          <ChevronLeft size={18} />
        </button>
      )}
      <p role="status" data-notice={!!notice || undefined}>
        {notice ? (
          <span key={refused.times} className={notice === refused.why ? styles.refused : undefined}>
            {notice}
          </span>
        ) : (
          <>
            <strong>{title}</strong>
            {note && <small>{note}</small>}
          </>
        )}
      </p>
      {end}
    </div>
  );
  const erase = bars && deleteBars(sheet, bars);
  const tools = erase && (
    <>
      <button
        type="button"
        className={`${styles.icon} ${styles.add}`}
        aria-label={`Add a blank bar after ${named}`}
        title={`Add a blank bar after ${named}`}
        onClick={() => run(addBlank(sheet, bars))}
      >
        <Plus size={17} />
        <span>Bar</span>
      </button>
      <button
        type="button"
        className={styles.icon}
        aria-label={`Delete ${named}`}
        title={`Delete ${named}`}
        aria-disabled={'error' in erase || undefined}
        onClick={() => {
          const outcome = settleRepeat(sheet, erase);
          setChosen(undefined);
          if ('error' in outcome) return apply(outcome);
          // The next bars are now under the bin.
          ignoreDoubleTap();
          const notice = [`${head} deleted.`, outcome.notice].filter(Boolean).join(' ');
          apply({ ...outcome, notice });
        }}
      >
        <Trash2 size={17} />
      </button>
      <button
        type="button"
        className={styles.icon}
        aria-label="Clear selection"
        onClick={() => onSelect(undefined)}
      >
        <X size={17} />
      </button>
    </>
  );

  const content = !bars ? (
    <p className={styles.hint} role="status">
      {notice ||
        (picking ? 'Tap the first bar, then the last' : 'Tap a bar, or hold and drag over several')}
    </p>
  ) : level === 'repeat' && passage ? (
    <>
      {row(
        head,
        plays &&
          plays.length <= NOTE_MAX &&
          plays.split(/ (?=then )/).map((time, i) => (
            <Fragment key={i}>
              {!!i && ' '}
              <span>{time}</span>
            </Fragment>
          )),
        <Plays
          key={passage.start}
          passage={passage}
          onChange={(plays) => run(changePassage(sheet, passage, withPlays(passage, plays)))}
        />,
      )}
      <div className={styles.actions}>
        <Wide
          icon={<EndingIcon />}
          label={passage.endings ? 'Add ending' : 'Different ending'}
          plan={copyEnding(sheet, passage)}
          run={run}
        />
        <Wide
          icon={<Unlink size={16} />}
          label="Remove repeat"
          plan={changePassage(sheet, passage)}
          run={run}
        />
      </div>
    </>
  ) : level === 'ending' && within?.endings && ending >= 0 ? (
    <>
      {row(`Ending ${passesText(within.endings[ending].passes).slice(0, -1)}`, head, tools)}
      <EndingActions sheet={sheet} passage={within} index={ending} run={run} write={write} />
    </>
  ) : level === 'rest' && rest ? (
    <>
      {row(
        head,
        'Multi-bar rest',
        <RestCount
          key={rest.bar}
          rest={rest}
          inputRef={restInput}
          skipBlurRef={skipRestBlur}
          onChange={(count) => apply(resizeMultiBarRest(sheet, rest.bar, count))}
        />,
      )}
      <div className={styles.actions}>
        <Chips key={rest.bar} label="Common lengths" className={styles.restChips}>
          {REST_QUICK_COUNTS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={rest.bars === n}
              onMouseDown={holdRestFocus}
              onClick={() => runRestAction(() => apply(resizeMultiBarRest(sheet, rest.bar, n)))}
            >
              {n}
            </button>
          ))}
        </Chips>
        <button
          type="button"
          className={`${styles.wide} ${styles.restWriteOut}`}
          onMouseDown={holdRestFocus}
          onClick={() =>
            runRestAction(() => {
              setChosen(undefined);
              apply(writeOutMultiBarRest(sheet, rest.bar));
            })
          }
        >
          Write out
        </button>
      </div>
    </>
  ) : level === 'signs' ? (
    <>
      {row(head, '', tools)}
      <Signs sheet={sheet} bars={bars} write={write} />
    </>
  ) : (
    <>
      {row(head, '', tools, false)}
      <BarActions
        sheet={sheet}
        bars={bars}
        run={run}
        open={(to) => setLevel(to)}
        passage={passage}
        ending={ending >= 0}
        moves={!!sheet.passages?.some((p) => p.start <= bars[1] && p.end >= bars[0])}
        again={() => {
          setChosen(undefined);
          apply(repeatSelection(sheet, selection!));
        }}
      />
    </>
  );

  return (
    <PillSheet
      title="Repeats"
      subtitle={name}
      className={`${editor.editor} ${styles.page}`}
      back
      closeLabel="Back to the score"
      initialFocus=".pill-sheet-dismiss"
      onClose={close}
      footer={
        <div
          ref={shelf}
          className={styles.shelf}
          role="group"
          aria-label="Repeat what is selected"
          onClickCapture={() => (pressed.current = performance.now())}
        >
          {content}
        </div>
      }
      actions={
        <>
          <span className={styles.history} data-playing={player.active || undefined}>
            <button
              type="button"
              className={editor.tool}
              aria-label="Undo"
              disabled={!canUndo}
              onClick={() => undo(false)}
            >
              <Undo2 size={17} />
            </button>
            <button
              type="button"
              className={editor.tool}
              aria-label="Redo"
              data-redo
              disabled={!canRedo}
              onClick={() => undo(true)}
            >
              <Redo2 size={17} />
            </button>
          </span>
          {player.active && (
            <EditorTransport
              player={player}
              sheet={sheet}
              className={editor.tool}
              onOptions={onOptions}
            />
          )}
          <span className={editor.space} />
          <EditorPlayButton
            player={player}
            className={editor.tool}
            disabled={false}
            onToggle={onPlay}
          />
          <PillHeroButton
            kind="secondary"
            className={styles.selectToggle}
            icon={picking ? <Check size={15} /> : <SquareDashedMousePointer size={14} />}
            aria-pressed={picking}
            onClick={() => {
              // One bar is where the page starts, not a choice to build on.
              onClearNotice();
              if (!picking && (!bars || bars[0] === bars[1])) onSelect(undefined);
              setPicking(!picking);
            }}
          >
            Select
          </PillHeroButton>
        </>
      }
    >
      <ScoreLanes
        sheet={sheet}
        selected={bars}
        picking={picking}
        playing={player.active ? player.bar : undefined}
        player={player}
        onSelect={onSelect}
      />
    </PillSheet>
  );
}

/** What can be done with any run of bars. One that cannot be done says why when it is tapped. */
function BarActions({
  sheet,
  bars,
  passage,
  ending,
  moves,
  run,
  open,
  again,
}: {
  sheet: DrumSheet;
  bars: Range;
  /** The repeat around exactly these bars. */
  passage: Passage | undefined;
  /** Whether these bars are an ending already. */
  ending: boolean;
  /** Whether some of them are in a repeat, which barlines here would take along. */
  moves: boolean;
  run: (plan: RepeatPlan) => void;
  open: (level: Level) => void;
  again: () => void;
}) {
  const [from, to] = bars;
  const plans = useMemo(() => {
    const range: Range = [from, to];
    return {
      repeat: repeatBars(sheet, range),
      add: addSign(sheet, range),
      sign: linksIn(sheet, range).length ? undefined : makeSign(sheet, range),
      ending: makeEnding(sheet, range),
    };
  }, [sheet, from, to]);
  return (
    <div className={styles.actions}>
      <Act
        icon={<RepeatIcon />}
        label={moves && !passage ? 'Move' : 'Repeat'}
        title={moves && !passage ? 'Move the repeat to these bars' : 'Put repeat barlines around'}
        off={!passage && 'error' in plans.repeat}
        onClick={() => (passage ? open('repeat') : run(plans.repeat))}
      />
      <Act
        icon={<Glyph name="repeat1Bar" box="-16 -16 32 32" />}
        label="Add %"
        title="Add a % after, to repeat these bars"
        off={'error' in plans.add}
        onClick={() => run(plans.add)}
      />
      {plans.sign ? (
        <Act
          icon={
            <span className={styles.made}>
              <Glyph name="repeat1Bar" box="-16 -16 32 32" />
            </span>
          }
          label="Make %"
          title="Make these bars a %, to repeat what comes before"
          off={'error' in plans.sign}
          onClick={() => run(plans.sign!)}
        />
      ) : (
        <Act
          icon={<PenLine size={18} />}
          label="Write out"
          title="Write out the repeated music"
          onClick={() => run(writeOutBars(sheet, bars))}
        />
      )}
      <Act
        icon={<CopyPlus size={18} />}
        label="Duplicate"
        title="Duplicate straight after"
        onClick={again}
      />
      <Act
        icon={<EndingIcon />}
        label="Ending"
        title="Make this an ending"
        off={!ending && 'error' in plans.ending}
        onClick={() => (ending ? open('ending') : run(plans.ending))}
      />
      <Act
        icon={<Glyph name="segno" box="-20 -38 40 46" />}
        label="Signs"
        title="Segno, Coda, D.C. and D.S."
        onClick={() => open('signs')}
      />
    </div>
  );
}

function Act({
  icon,
  label,
  title,
  off = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  off?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.act}
      title={title}
      aria-disabled={off || undefined}
      onClick={onClick}
    >
      <span>{icon}</span>
      {label}
    </button>
  );
}
function Wide({
  icon,
  label,
  plan,
  run,
}: {
  icon: ReactNode;
  label: string;
  plan: RepeatPlan;
  run: (plan: RepeatPlan) => void;
}) {
  return (
    <button
      type="button"
      className={styles.wide}
      aria-disabled={'error' in plan || undefined}
      onClick={() => run(plan)}
    >
      {icon} {label}
    </button>
  );
}

/** How many bars a multi-bar rest lasts, matching the Plays stepper. */
function RestCount({
  rest,
  inputRef,
  skipBlurRef,
  onChange,
}: {
  rest: MultiBarRest;
  inputRef: { current: HTMLInputElement | null };
  skipBlurRef: { current: boolean };
  onChange: (bars: number) => void;
}) {
  const { bars } = rest;
  const [typed, setTyped] = useState<string>();
  const [prevBars, setPrevBars] = useState(bars);
  if (prevBars !== bars) {
    setPrevBars(bars);
    setTyped(undefined);
  }
  const shown = typed ?? `${bars}`;
  const parsed = typed !== undefined && typed !== '' ? Number(typed) : undefined;
  const current =
    parsed !== undefined && Number.isInteger(parsed) && parsed >= 1
      ? Math.min(MULTI_BAR_REST_MAX, parsed)
      : bars;
  function commit() {
    setTyped(undefined);
    if (skipBlurRef.current) return;
    if (+shown >= 1 && +shown !== bars) onChange(+shown);
  }
  function step(next: number) {
    skipBlurRef.current = true;
    setTyped(undefined);
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
    skipBlurRef.current = false;
    onChange(next);
  }
  return (
    <div className={styles.plays} role="group" aria-label="Rest length">
      <button
        type="button"
        className={styles.icon}
        aria-label="One fewer bar"
        aria-disabled={current <= 1 || undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => current > 1 && step(current - 1)}
      >
        <Minus size={16} />
      </button>
      <label>
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          aria-label="Bars of rest"
          value={shown}
          style={{ width: `${Math.max(1, shown.length) + 0.5}ch` }}
          maxLength={2}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <span className={styles.restUnit}>bars</span>
      </label>
      <button
        type="button"
        className={styles.icon}
        aria-label="One more bar"
        aria-disabled={current >= MULTI_BAR_REST_MAX || undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => current < MULTI_BAR_REST_MAX && step(current + 1)}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

/** How many times a passage is played in all. */
function Plays({ passage, onChange }: { passage: Passage; onChange: (plays: number) => void }) {
  const { plays } = passage;
  const [typed, setTyped] = useState<string>();
  const shown = typed ?? `${plays}`;
  function commit() {
    setTyped(undefined);
    if (+shown >= 2 && +shown !== plays) onChange(+shown);
  }
  return (
    <div className={styles.plays} role="group" aria-label="Times played">
      <button
        type="button"
        className={styles.icon}
        aria-label="One fewer play"
        aria-disabled={plays <= 2 || undefined}
        onClick={() => plays > 2 && onChange(plays - 1)}
      >
        <Minus size={16} />
      </button>
      <label>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Total plays"
          value={shown}
          style={{ width: `${Math.max(1, shown.length) + 0.5}ch` }}
          maxLength={3}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        ×
      </label>
      <button
        type="button"
        className={styles.icon}
        aria-label="One more play"
        aria-disabled={plays >= 999 || undefined}
        onClick={() => plays < 999 && onChange(plays + 1)}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

function EndingActions({
  sheet,
  passage,
  index,
  run,
  write,
}: {
  sheet: DrumSheet;
  passage: Passage;
  index: number;
  run: (plan: RepeatPlan) => void;
  write: (plan: RepeatPlan) => void;
}) {
  const endings = passage.endings!;
  const last = index === endings.length - 1;
  return (
    <div className={styles.actions}>
      {passage.plays > endings.length && passage.plays <= PASSES_MAX && (
        <Chips key={index} label="Played on">
          {Array.from({ length: passage.plays }, (_, i) => {
            const own = endings[index].passes.includes(i + 1);
            const moved = movePass(passage, i + 1, index);
            return (
              <button
                key={i}
                type="button"
                aria-label={`Time ${i + 1}`}
                aria-pressed={own}
                aria-disabled={(!own && !moved) || undefined}
                onClick={() => {
                  if (own) return;
                  write(
                    moved
                      ? changePassage(sheet, passage, moved)
                      : {
                          error:
                            i + 1 === passage.plays
                              ? 'The last time through always takes the last ending.'
                              : 'Each ending needs a time of its own.',
                        },
                  );
                }}
              >
                {i + 1}
              </button>
            );
          })}
        </Chips>
      )}
      <Wide
        icon={last ? <Unlink size={16} /> : <Combine size={16} />}
        label={last ? 'Remove ending' : 'Join to next'}
        plan={dropEnding(sheet, passage, index)}
        run={run}
      />
    </div>
  );
}

const RETURNS = (['da-capo', 'dal-segno'] as const).flatMap((kind) =>
  ([undefined, 'fine', 'coda'] as const).map((until) => ({ kind, ...(until && { until }) })),
);
/** The signs that send the player back, on and out. Segno and Coda open the first of these bars,
 * and the others close the last. A score has one of each, so one written elsewhere moves here. */
function Signs({
  sheet,
  bars: [from, to],
  write,
}: {
  sheet: DrumSheet;
  bars: Range;
  write: (plan: RepeatPlan) => void;
}) {
  const signs: Jump[] = [
    { kind: 'segno', bar: from },
    { kind: 'coda', bar: from },
    { kind: 'to-coda', bar: to },
    { kind: 'fine', bar: to },
    ...RETURNS.map((back) => ({ ...back, bar: to })),
  ];
  const written = sheet.signs?.some((s) => s.bar === from && s.kind === 'written');
  return (
    <Chips key={`${from} ${to}`} label="Signs" className={styles.actions}>
      {signs.map((jump) => {
        const text = jumpText(jump);
        const same = sheet.jumps?.find((j) => jumpText(j) === text);
        const plan = toggleJump(sheet, jump);
        return (
          <button
            key={text}
            type="button"
            aria-pressed={same?.bar === jump.bar}
            aria-disabled={'error' in plan || undefined}
            onClick={() => write(plan)}
          >
            {(jump.kind === 'segno' || jump.kind === 'coda') && (
              <Glyph name={jump.kind} box="-20 -38 40 46" />
            )}
            {text}
            {same && same.bar !== jump.bar && <small>bar {same.bar + 1}</small>}
          </button>
        );
      })}
      {from === to && !linksIn(sheet, [from, to]).length && (
        <button
          type="button"
          aria-pressed={!!written}
          onClick={() => write(keepWritten(sheet, from))}
        >
          Keep written in print
        </button>
      )}
    </Chips>
  );
}
/** A row of choices that scrolls when it is too long, open where the first one chosen shows. */
function Chips({
  label,
  className = '',
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  const measure = () => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setFade((old) => (old.left === left && old.right === right ? old : { left, right }));
  };
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    el.querySelector('[aria-pressed="true"]')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={row}
      className={`${className} ${styles.chips}`}
      role="group"
      aria-label={label}
      data-scrolled={fade.left || undefined}
      data-more={fade.right || undefined}
      onScroll={measure}
    >
      {children}
    </div>
  );
}

function Glyph({ name, box }: { name: 'repeat1Bar' | 'segno' | 'coda'; box: string }) {
  return (
    <svg width="20" height="20" viewBox={box} fill="currentColor" aria-hidden="true">
      <path d={symbols[name]} />
    </svg>
  );
}
function RepeatIcon() {
  return (
    <svg width="25" height="20" viewBox="-19 -4 60 48" fill="currentColor" aria-hidden="true">
      <path d="M-17 0h5v40h-5zM-9 0h2v40h-2zM29 0h2v40h-2zM34 0h5v40h-5z" />
      <path transform="translate(-2 20)" d={symbols.repeatDots} />
      <path transform="translate(22 20)" d={symbols.repeatDots} />
    </svg>
  );
}
function EndingIcon() {
  return (
    <svg width="22" height="18" viewBox="0 0 22 18" fill="none" aria-hidden="true">
      <path d="M2 16V3h19" stroke="currentColor" strokeWidth="1.7" />
      <text x="6" y="15" fontSize="11" fontWeight="700" fill="currentColor">
        1.
      </text>
    </svg>
  );
}

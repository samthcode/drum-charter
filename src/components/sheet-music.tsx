'use client';

import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Eye, EyeOff, Library as LibraryIcon, Music2, Pencil, Plus, Trash2 } from 'lucide-react';
import { DrumEditor } from './drum-editor';
import {
  describeScore,
  scoreName,
  scoreMeta,
  METRES,
  musicCopy,
  newDrumSheet,
  saveMusic,
  supportedMeter,
  type DrumSheet,
} from '@/lib/drums';
import { pluralize } from '@/lib/format';
import type { Library, LyricCue } from '@/lib/model-core';
import { useScoreLabels, useScoreList } from './score-list';
import { DrumKey, DrumScore } from './drum-stave';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import { useWorkspace, useWorkspaceActions } from './workspace';
import styles from './sheet-music.module.css';

const MusicScale = createContext(1);
// Keep the host chart mounted through an external view change or deletion.
// Only the reader is held. All saves still target the latest workspace.
export const HoldChart = createContext<((library: Library | null) => void) | null>(null);
function useHoldChart() {
  const hold = useContext(HoldChart);
  const { getLibrary } = useWorkspaceActions();
  useLayoutEffect(() => {
    if (!hold) return;
    hold(getLibrary());
    return () => hold(null);
  }, [hold, getLibrary]);
}
const OpenMusic = createContext<((sheet: DrumSheet) => void) | null | undefined>(undefined);
export function DrumPreview({
  sheet,
  sourceMeter,
  onClose,
  onEdit,
  onVisibility,
  onDelete,
}: {
  sheet: DrumSheet;
  sourceMeter?: string;
  onClose: () => void;
  onEdit?: (sheet: DrumSheet) => void;
  onVisibility?: () => void;
  onDelete?: () => void;
}) {
  const description = useId();
  useHoldChart();
  const [editing, setEditing] = useState(false);
  const transitioning = useRef(false);
  const modal = useRef<PillSheetHandle>(null);
  if (editing && onEdit)
    return (
      <DrumEditor
        initial={sheet}
        sourceMeter={sourceMeter}
        onSave={onEdit}
        onClose={onClose}
        fromPreview
      />
    );
  return (
    <PillSheet
      className={styles.preview}
      sheetRef={modal}
      title={scoreName(sheet)}
      subtitle={scoreMeta(sheet)}
      initialFocus=".pill-sheet-dismiss"
      onClose={() => {
        if (transitioning.current) flushSync(() => setEditing(true));
        else onClose();
      }}
      actions={
        onEdit ? (
          <>
            {onDelete && (
              <button
                type="button"
                className={styles.action}
                onClick={() => modal.current?.close({ onAfterClose: onDelete })}
              >
                <Trash2 size={15} /> Delete
              </button>
            )}
            {onVisibility && (
              <button
                type="button"
                className={styles.action}
                onClick={() => modal.current?.close({ onAfterClose: onVisibility })}
              >
                {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                {sheet.hidden ? 'Show inline' : 'Hide this sheet'}
              </button>
            )}
            <PillHeroButton
              onClick={() => {
                transitioning.current = true;
                modal.current?.close({ bump: false, handoff: true });
              }}
            >
              <Pencil size={15} />
              Edit
            </PillHeroButton>
          </>
        ) : (
          <span className={styles.readOnly}>Tap the music to close</span>
        )
      }
    >
      <button
        type="button"
        aria-label="Close preview"
        aria-describedby={description}
        className={styles.full}
        onClick={() => modal.current?.close()}
      >
        <DrumScore sheet={sheet} large id={description} />
      </button>
      <DrumKey />
    </PillSheet>
  );
}

/** Static previews show a count, without nesting buttons inside arrangement links. */
export function MusicSummary({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  return <OpenMusic value={hidden ? null : undefined}>{children}</OpenMusic>;
}

/** One preview shared across chart rows, the section reader and lyric cues. */
export function MusicReader({
  scale,
  hidden,
  meterForSheet,
  onUpdate,
  children,
}: {
  hidden?: boolean;
  scale: number;
  meterForSheet: (id: string) => string;
  onUpdate?: (sheet: DrumSheet, original: DrumSheet) => void;
  children: ReactNode;
}) {
  const [sheet, open] = useState<DrumSheet | null>(null);
  const { mutate } = useWorkspace();
  return (
    <OpenMusic value={hidden ? null : open}>
      <MusicScale value={scale}>{children}</MusicScale>
      {sheet && (
        <DrumPreview
          sheet={sheet}
          sourceMeter={meterForSheet(sheet.id)}
          onClose={() => open(null)}
          onVisibility={
            onUpdate ? () => onUpdate({ ...sheet, hidden: !sheet.hidden }, sheet) : undefined
          }
          onEdit={
            onUpdate
              ? (next) => {
                  if (JSON.stringify(next) === JSON.stringify(sheet)) return;
                  onUpdate(next, sheet);
                  mutate((lib) => saveMusic(lib, next));
                }
              : undefined
          }
        />
      )}
    </OpenMusic>
  );
}

export function CueMusic({ cue }: { cue?: LyricCue }) {
  if (!cue?.sheets?.length) return null;
  const position =
    cue.placement === 'end' ? 'End of' : cue.placement === 'before' ? 'Before' : 'After';
  return <InlineMusic sheets={cue.sheets} owner={`${position} lyric line ${cue.line + 1}`} />;
}

export function InlineMusic({ sheets, owner }: { sheets?: DrumSheet[]; owner: string }) {
  const open = useContext(OpenMusic);
  const scale = useContext(MusicScale);
  const labels = useScoreLabels(sheets ?? []);
  if (!sheets?.length || open === null) return null;
  if (!open)
    return (
      <span className={styles.summary}>
        <Music2 size={13} aria-hidden="true" />
        {pluralize(sheets.length, 'sheet')}
      </span>
    );
  return (
    <span className={styles.inline}>
      {sheets.map((sheet, index) => (
        <button
          key={sheet.id}
          type="button"
          className={styles.score}
          aria-label={
            'Preview ' +
            labels.label(sheet, index, '· ' + pluralize(sheet.bars.length, 'bar')) +
            ' · ' +
            owner
          }
          aria-describedby={labels.description(index)}
          onClick={() => open(sheet)}
        >
          <span className={styles.collapsed} data-hidden={!!sheet.hidden}>
            <Music2 size={14} />
            <span>
              {scoreName(sheet)} · {pluralize(sheet.bars.length, 'bar')}
            </span>
          </span>
          {sheet.hidden ? (
            <span hidden id={labels.description(index)}>
              {describeScore(sheet)}
            </span>
          ) : (
            <DrumScore sheet={sheet} scale={scale} id={labels.description(index)} />
          )}
        </button>
      ))}
    </span>
  );
}

function ExampleMeter({
  meter,
  onClose,
  onPick,
}: {
  meter: string;
  onClose: () => void;
  onPick: (meter: string) => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  return (
    <PillSheet
      title="Choose a time signature"
      subtitle={`The chart’s ${meter} isn’t available for drum scores. Choose a metre for this example only.`}
      initialFocus=".pill-sheet-dismiss"
      sheetRef={modal}
      onClose={onClose}
      actions={<span className={styles.readOnly}>The chart stays in {meter}</span>}
    >
      {METRES.map((choice) => (
        <button
          key={choice}
          type="button"
          className={styles.pick}
          onClick={() => modal.current?.close({ onAfterClose: () => onPick(choice) })}
        >
          {choice}
        </button>
      ))}
    </PillSheet>
  );
}

function MusicPicker({
  sheets,
  onPick,
  onClose,
}: {
  sheets: DrumSheet[];
  onPick: (sheet: DrumSheet) => void;
  onClose: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const [query, setQuery] = useState('');
  const { visible: matches, more } = useScoreList(sheets, query);
  const labels = useScoreLabels(sheets);
  return (
    <PillSheet
      title="From Sheet Music"
      actions={<span className={styles.readOnly}>Tap a score to insert a copy</span>}
      subtitle="The original stays in Sheet Music."
      sheetRef={modal}
      initialFocus=".pill-sheet-dismiss"
      onClose={onClose}
    >
      <input
        aria-label="Search sheet music"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by name or metre"
      />
      {matches.map((s, index) => (
        <button
          type="button"
          className={styles.pick}
          key={s.id}
          aria-label={'Insert ' + labels.label(s, index)}
          aria-describedby={labels.description(index)}
          onClick={() => modal.current?.close({ onAfterClose: () => onPick(musicCopy(s)) })}
        >
          <span>
            <strong>{scoreName(s)}</strong> <small>{scoreMeta(s)}</small>
          </span>
          <DrumScore sheet={s} id={labels.description(index)} />
        </button>
      ))}
      {more}
      {!matches.length && <p className="muted">No matching scores</p>}
    </PillSheet>
  );
}

/** Embedded in the parent form. Music is saved independently on Insert, the placement on Save. */
export function SheetAttachments({
  sheets,
  onChange,
  meter,
}: {
  sheets: DrumSheet[];
  onChange: (next: DrumSheet[]) => void;
  meter: string;
}) {
  const { library, mutate } = useWorkspace();
  useHoldChart();
  const [draft, setDraft] = useState<DrumSheet | null>(null);
  const [picking, setPicking] = useState(false);
  const [choosingMeter, setChoosingMeter] = useState(false);
  const saved = library.sheetMusic ?? [];
  const labels = useScoreLabels(sheets);
  const container = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!reveal.current || draft || picking) return;
    const button = container.current?.querySelector<HTMLButtonElement>(
      `[data-attachment="${reveal.current}"]`,
    );
    reveal.current = null;
    if (!button) return;
    button.focus({ preventScroll: true });
    // Wait for the thumbnail to wrap at its measured width. Only the form
    // should scroll, leaving the underlying chart in its reading position.
    const frame = requestAnimationFrame(() => {
      const body = button.closest<HTMLElement>('.pill-sheet-body');
      if (!body) return;
      const viewport = body.getBoundingClientRect();
      const item = button.getBoundingClientRect();
      if (item.bottom > viewport.bottom || item.top < viewport.top) {
        body.scrollTop += item.top - viewport.top - 8;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, picking, sheets]);
  function insert(sheet: DrumSheet) {
    reveal.current = sheet.id;
    onChange([...sheets, sheet]);
  }
  const existing = draft && sheets.some((s) => s.id === draft.id);
  function save(next: DrumSheet) {
    if (!existing || JSON.stringify(next) !== JSON.stringify(draft))
      mutate((lib) => saveMusic(lib, next));
    if (existing) onChange(sheets.map((s) => (s.id === next.id ? next : s)));
    else insert(next);
  }
  return (
    <div className={styles.attachments} ref={container}>
      <div className={styles.tools}>
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            if (meter && !supportedMeter(meter)) setChoosingMeter(true);
            else setDraft(newDrumSheet(meter));
          }}
        >
          <Plus size={15} />
          Add sheet music
        </button>
        {saved.length > 0 && (
          <button type="button" className={styles.action} onClick={() => setPicking(true)}>
            <LibraryIcon size={14} />
            From Sheet Music
          </button>
        )}
      </div>
      {sheets.map((sheet, index) => (
        <div key={sheet.id} className={styles.item}>
          <button
            type="button"
            className={styles.pick}
            data-attachment={sheet.id}
            aria-label={'Edit ' + labels.label(sheet, index)}
            aria-describedby={labels.description(index)}
            onClick={() => setDraft(sheet)}
          >
            <span>
              <strong>{scoreName(sheet)}</strong> <small>{scoreMeta(sheet)}</small>
            </span>
            <DrumScore sheet={sheet} id={labels.description(index)} />
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label={`${sheet.hidden ? 'Show inline' : 'Hide this sheet'} · ${index + 1} · ${scoreName(sheet)}`}
            onClick={() =>
              onChange(sheets.map((s) => (s === sheet ? { ...s, hidden: !s.hidden } : s)))
            }
          >
            {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label={'Remove ' + labels.label(sheet, index)}
            aria-describedby={labels.description(index)}
            onClick={() => onChange(sheets.filter((s) => s !== sheet))}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      {(draft || picking || choosingMeter) &&
        createPortal(
          <>
            {choosingMeter && (
              <ExampleMeter
                meter={meter}
                onClose={() => setChoosingMeter(false)}
                onPick={(selected) => setDraft(newDrumSheet(selected))}
              />
            )}
            {draft && (
              <DrumEditor
                initial={draft}
                insert={!existing}
                sourceMeter={meter}
                onSave={save}
                onClose={() => setDraft(null)}
              />
            )}
            {picking && (
              <MusicPicker sheets={saved} onPick={insert} onClose={() => setPicking(false)} />
            )}
          </>,
          document.querySelector('.app-shell') ?? document.body,
        )}
    </div>
  );
}

/** Clearing a chart removes placements. The independent scores stay in Sheet Music. */
export function useMusicWarning() {
  const [warning, setWarning] = useState<{
    count: number;
    label: string;
    proceed: () => void;
  } | null>(null);
  const modal = useRef<PillSheetHandle>(null);
  function warn(count: number, label: string, proceed: () => void) {
    if (count) setWarning({ count, label, proceed });
    else proceed();
  }
  const confirmation = warning && (
    <PillSheet
      sheetRef={modal}
      title={warning.label + '?'}
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Cancel"
      onClose={() => setWarning(null)}
      actions={
        <PillHeroButton onClick={() => modal.current?.close({ onAfterClose: warning.proceed })}>
          {warning.label}
        </PillHeroButton>
      }
    >
      <p>
        This removes {pluralize(warning.count, 'sheet')} from the chart. Your scores stay in Sheet
        Music.
      </p>
    </PillSheet>
  );
  return { warn, confirmation };
}

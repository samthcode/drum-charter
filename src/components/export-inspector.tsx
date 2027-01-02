'use client';

import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, CopyPlus, Ellipsis, Trash2, X } from 'lucide-react';
import { MAX_PRESETS, MAX_PRESET_NAME, isPresetNameTaken, type ExportFormat } from '@/lib/export';
import type { Page } from '@/lib/print/display';
import {
  SECTION_KEYS,
  groupSummary,
  pageSummary,
  valueLabel,
  type ChartLook,
  type Control,
  type ControlGroup,
  type LookKind,
  type ScoreLook,
  type SectionException,
  type SectionKey,
} from '@/lib/print/look';
import { PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { PrintPage } from './print-page';
import { useDiscardGuard } from './discard-guard';
import { Field, PillSheet, Switch, type PillSheetHandle } from './ui';
import styles from './export-page.module.css';

export type AnyLook = ChartLook | ScoreLook;
type Groups = readonly ControlGroup<AnyLook>[];

const isSectionKey = (key: PropertyKey): key is SectionKey =>
  (SECTION_KEYS as readonly PropertyKey[]).includes(key);

/** Settings that do nothing for the current format are dimmed, not hidden. */
function dimmed(control: Control<AnyLook>, format: ExportFormat) {
  return format === 'pdf' ? Boolean(control.text) : Boolean(control.print);
}

function ControlRow({
  control,
  look,
  format,
  onChange,
}: {
  control: Control<AnyLook>;
  look: AnyLook;
  format: ExportFormat;
  /** `gentle` marks a value still being dragged, which is saved once it settles. */
  onChange: (key: string, value: unknown, gentle?: boolean) => void;
}) {
  const labelId = useId();
  const key = control.key as string;
  const value = (look as Record<string, unknown>)[key];
  if (control.when && !control.when(look)) return null;
  const dim = dimmed(control, format);
  const note = dim ? (format === 'pdf' ? 'Markdown and text only' : 'PDF only') : undefined;
  const label = (
    <span id={labelId} className={styles.controlLabel}>
      {control.label}
      {note && <small>{note}</small>}
    </span>
  );
  switch (control.type) {
    case 'toggle':
      return (
        <div className={styles.control} data-dim={dim || undefined}>
          {label}
          <Switch
            checked={Boolean(value)}
            disabled={dim}
            aria-labelledby={labelId}
            onChange={(next) => onChange(key, next)}
          />
        </div>
      );
    case 'choice':
      return (
        <div className={`${styles.control} ${styles.stacked}`} data-dim={dim || undefined}>
          {label}
          <div
            className={styles.segment}
            data-grid={control.options.length === 6 ? '3' : undefined}
            role="group"
            aria-labelledby={labelId}
          >
            {control.options.map(([option, text]) => (
              <button
                key={String(option)}
                type="button"
                className={styles.segmentItem}
                aria-pressed={String(value) === String(option)}
                disabled={dim}
                onClick={() => onChange(key, option)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      );
    case 'range':
      return (
        <div className={`${styles.control} ${styles.stacked}`} data-dim={dim || undefined}>
          {label}
          <div className={styles.range}>
            <input
              type="range"
              min={control.min}
              max={control.max}
              step={control.step}
              value={Number(value)}
              disabled={dim}
              aria-labelledby={labelId}
              aria-valuetext={`${value}${control.unit}`}
              onChange={(event) => onChange(key, Number(event.target.value), true)}
            />
            <output aria-hidden="true">
              {String(value)}
              {control.unit}
            </output>
          </div>
        </div>
      );
    case 'swatch':
      return (
        <div className={styles.control} data-dim={dim || undefined}>
          {label}
          <div className={styles.swatches} role="group" aria-labelledby={labelId}>
            {control.options.map((colour) => (
              <button
                key={colour}
                type="button"
                style={{ background: colour }}
                aria-label={`Accent ${colour}`}
                aria-pressed={value === colour}
                disabled={dim}
                onClick={() => onChange(key, colour)}
              />
            ))}
          </div>
        </div>
      );
  }
}

export type Preset = { id: string; name: string; mine: boolean; thumb: Page | undefined };

/** Preset name, its state and what can be done with it, then live thumbnails of each preset. */
export function PresetPicker({
  presets,
  current,
  defaultId,
  dirty,
  onPick,
  onRevert,
  onSave,
  onSaveAsNew,
  onManage,
}: {
  presets: readonly Preset[];
  current: Preset;
  defaultId: string | undefined;
  dirty: boolean;
  onPick: (id: string) => void;
  onRevert: () => void;
  onSave: () => void;
  onSaveAsNew: () => void;
  onManage: () => void;
}) {
  // Keep the preset in use in view: after Save as new it is the last of the strip.
  const strip = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    const box = strip.current;
    const item = box?.querySelector('[aria-pressed="true"]');
    if (!box || !item) return;
    const outer = box.getBoundingClientRect();
    const inner = item.getBoundingClientRect();
    const left =
      inner.left < outer.left
        ? inner.left - outer.left - 6
        : inner.right > outer.right
          ? inner.right - outer.right + 6
          : 0;
    const instant = !shown.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    shown.current = true;
    if (left) box.scrollBy({ left, behavior: instant ? 'auto' : 'smooth' });
  }, [current.id]);
  return (
    <>
      <div className={styles.presetBar}>
        <span className={styles.presetName}>
          <span>Preset</span> <strong>{current.name}</strong>
          {dirty && <em> · edited</em>}
        </span>
        <div className={styles.presetActions}>
          {dirty && (
            <>
              <button type="button" className={styles.link} onClick={onRevert}>
                Revert
              </button>
              {current.mine ? (
                <button type="button" className={styles.link} onClick={onSave}>
                  Save
                </button>
              ) : (
                <button type="button" className={styles.link} onClick={onSaveAsNew}>
                  Save as new
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className={styles.iconLink}
            aria-label={`Manage preset ${current.name}`}
            title="Manage presets"
            onClick={onManage}
          >
            <Ellipsis size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div ref={strip} className={styles.presets} role="group" aria-label="Presets">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={styles.preset}
            aria-pressed={preset.id === current.id}
            aria-label={`${preset.name}${preset.id === defaultId ? ', default' : ''}`}
            onClick={() => onPick(preset.id)}
          >
            <span className={styles.thumbFrame} aria-hidden="true">
              <span className={styles.thumb}>
                {preset.thumb && <PrintPage page={preset.thumb} label="" />}
              </span>
            </span>
            <span className={styles.presetLabel}>
              <span>{preset.name}</span>
              {preset.id === defaultId && <span className={styles.defaultDot} />}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

/** Prompt for a name when creating or duplicating a custom preset. */
export function CreatePresetSheet({
  initialName,
  taken,
  atLimit,
  subtitle,
  onClose,
  onCreate,
}: {
  initialName: string;
  taken: readonly { id: string; name: string }[];
  atLimit: boolean;
  subtitle: string;
  onClose: () => void;
  onCreate: (name: string) => void;
}) {
  const sheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const formId = useId();
  const [name, setName] = useState(initialName.slice(0, MAX_PRESET_NAME));
  const trimmed = name.trim();
  const tooLong = !saveFlash.succeeded && trimmed.length > MAX_PRESET_NAME;
  const duplicate = !saveFlash.succeeded && isPresetNameTaken(trimmed, taken);
  const limitReached = !saveFlash.succeeded && atLimit;
  const hint = limitReached
    ? `You’ve reached the ${MAX_PRESETS}-preset limit. Delete an existing preset to save a new one.`
    : tooLong
      ? `Names must be ${MAX_PRESET_NAME} characters or fewer.`
      : duplicate
        ? 'A preset with that name already exists.'
        : undefined;
  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && trimmed !== initialName.slice(0, MAX_PRESET_NAME).trim(),
    sheet: sheetRef,
    what: 'This preset has not been saved yet.',
  });
  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="Save as new preset"
        subtitle={subtitle}
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Cancel"
        initialFocus="input"
        actions={
          <PillHeroButton
            type="submit"
            form={formId}
            icon={<Check size={15} />}
            succeeded={saveFlash.succeeded}
            successLabel="Saved"
            disabled={!saveFlash.succeeded && (atLimit || !trimmed || tooLong || duplicate)}
          >
            Save preset
          </PillHeroButton>
        }
      >
        <form
          id={formId}
          className={styles.presetForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (atLimit || !trimmed || tooLong || duplicate || saveFlash.succeeded) return;
            onCreate(trimmed);
            saveFlash.trigger();
            sheetRef.current?.close({
              bump: true,
              flashDelayMs: SUCCESS_CLOSE_MS,
            });
          }}
        >
          <Field label="Name" hint={hint}>
            <input
              value={name}
              maxLength={MAX_PRESET_NAME}
              autoComplete="off"
              aria-invalid={limitReached || tooLong || duplicate || undefined}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

/** Full preset manager: rename, update, duplicate/save as new, set default, and delete. */
export function PresetSheet({
  kind,
  preset,
  presets,
  defaultId,
  dirty,
  canDefault,
  onClose,
  onRename,
  onUpdate,
  onStartCreate,
  onDefault,
  onPick,
  onDelete,
}: {
  kind: LookKind;
  preset: Preset;
  presets: readonly Preset[];
  defaultId: string | undefined;
  dirty: boolean;
  /** Whether this preset can be made (or stop being) the default; the fallback always is. */
  canDefault: 'yes' | 'fallback';
  onClose: () => void;
  onRename: (name: string) => void;
  onUpdate: () => void;
  onStartCreate: () => void;
  onDefault: (on: boolean) => void;
  onPick: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const sheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const formId = useId();
  const defaultToggleId = useId();
  const [name, setName] = useState(preset.name);
  const trimmed = name.trim();
  const tooLong = trimmed.length > MAX_PRESET_NAME;
  const duplicate = preset.mine && isPresetNameTaken(trimmed, presets, preset.id);
  const isDefault = defaultId === preset.id;
  const customPresets = presets.filter((item) => item.mine);
  const subjectNoun = kind === 'score' ? 'scores' : 'charts and setlists';

  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && preset.mine && trimmed !== preset.name,
    sheet: sheetRef,
    what: 'The new name will be lost.',
  });
  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title={preset.mine ? 'Preset' : preset.name}
        subtitle={preset.mine ? 'Custom preset' : 'Built-in preset'}
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Close"
        initialFocus=".pill-sheet-dismiss"
        actions={
          preset.mine ? (
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Check size={15} />}
              succeeded={saveFlash.succeeded}
              successLabel="Saved"
              disabled={!trimmed || tooLong || duplicate}
            >
              Save
            </PillHeroButton>
          ) : undefined
        }
      >
        <form
          id={formId}
          className={styles.presetForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (!trimmed || tooLong || duplicate || saveFlash.succeeded) return;
            if (trimmed !== preset.name) onRename(trimmed);
            saveFlash.trigger();
            sheetRef.current?.close({ bump: true, flashDelayMs: SUCCESS_CLOSE_MS });
          }}
        >
          {preset.mine && (
            <Field
              label="Name"
              hint={
                tooLong
                  ? `Names must be ${MAX_PRESET_NAME} characters or fewer.`
                  : duplicate
                    ? 'A preset with that name already exists.'
                    : undefined
              }
            >
              <input
                value={name}
                maxLength={MAX_PRESET_NAME}
                autoComplete="off"
                aria-invalid={tooLong || duplicate || undefined}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          )}
          <div className={styles.control}>
            <span id={defaultToggleId} className={styles.controlLabel}>
              Use for new exports
              <small>
                {canDefault === 'fallback'
                  ? `Unless you choose another preset, ${subjectNoun} start from it.`
                  : `${kind === 'score' ? 'Scores' : 'Charts and setlists'} you haven’t styled yet start from it.`}
              </small>
            </span>
            <Switch
              checked={isDefault}
              disabled={canDefault === 'fallback'}
              aria-labelledby={defaultToggleId}
              onChange={onDefault}
            />
          </div>
          <div className={styles.presetSheetActions}>
            {preset.mine && dirty && (
              <button
                type="button"
                className={styles.sheetAction}
                onClick={() => sheetRef.current?.close({ bump: true, onAfterClose: onUpdate })}
              >
                Update “{preset.name}” with current edits
              </button>
            )}
            <button
              type="button"
              className={styles.sheetAction}
              onClick={() => sheetRef.current?.close({ swap: true, onAfterClose: onStartCreate })}
            >
              <CopyPlus size={16} aria-hidden="true" />
              {dirty ? 'Save current look as new preset…' : 'Duplicate as custom preset…'}
            </button>
          </div>
          {preset.mine && (
            <button
              type="button"
              className={styles.danger}
              onClick={() =>
                sheetRef.current?.close({ bump: true, onAfterClose: () => onDelete(preset.id) })
              }
            >
              Delete preset
            </button>
          )}
          {customPresets.length > 0 && (
            <div className={styles.presetList}>
              <h3>Saved presets</h3>
              <ul>
                {customPresets.map((item) => {
                  const active = item.id === preset.id;
                  const def = item.id === defaultId;
                  return (
                    <li key={item.id} className={styles.presetListItem}>
                      <button
                        type="button"
                        className={styles.presetListPick}
                        disabled={active}
                        onClick={() =>
                          sheetRef.current?.close({
                            bump: true,
                            onAfterClose: () => onPick(item.id),
                          })
                        }
                      >
                        <span>{item.name}</span>
                        {(active || def) && (
                          <small>
                            {[active && 'In use', def && 'Default'].filter(Boolean).join(' · ')}
                          </small>
                        )}
                      </button>
                      {!active && (
                        <button
                          type="button"
                          className={styles.presetListDelete}
                          aria-label={`Delete preset ${item.name}`}
                          onClick={() =>
                            sheetRef.current?.close({
                              bump: true,
                              onAfterClose: () => onDelete(item.id),
                            })
                          }
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

export type Selection = {
  el: Page['hits'][number]['el'];
  section?: { id: string; name: string };
  page?: number;
  occurrence?: number;
};

/** With nothing selected: a short summary of every group, each opening its settings. */
export function SummaryView({
  groups,
  look,
  onOpen,
  onHover,
  exceptions,
  children,
}: {
  groups: Groups;
  look: AnyLook;
  onOpen: (group: ControlGroup<AnyLook> | 'page') => void;
  onHover: (group: ControlGroup<AnyLook> | 'page' | null) => void;
  exceptions: ReactNode;
  children?: ReactNode;
}) {
  const hover = (group: ControlGroup<AnyLook> | 'page' | null) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') onHover(group);
    },
    onPointerLeave: () => onHover(null),
    onFocus: () => onHover(group),
    onBlur: () => onHover(null),
  });
  return (
    <>
      {children}
      <div className={styles.rows}>
        <button
          type="button"
          className={styles.row}
          onClick={() => onOpen('page')}
          {...hover('page')}
        >
          <span>Page &amp; type</span>
          <em>{pageSummary(look)}</em>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {groups
          .filter((group) => !group.page)
          .map((group) => (
            <button
              key={group.name}
              type="button"
              className={styles.row}
              onClick={() => onOpen(group)}
              {...hover(group)}
            >
              <span>{group.name}</span>
              <em>{groupSummary(group.name, look)}</em>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          ))}
      </div>
      {exceptions}
    </>
  );
}

/** One chip per section exception, each removable. */
export function ExceptionList({
  exceptions,
  names,
  groups,
  onRemove,
}: {
  exceptions: Record<string, SectionException>;
  names: ReadonlyMap<string, string>;
  groups: Groups;
  onRemove: (sectionId: string, key: SectionKey) => void;
}) {
  const labels = new Map<string, string>();
  for (const group of groups)
    for (const control of group.controls) labels.set(control.key as string, control.label);
  const chips = Object.entries(exceptions).flatMap(([id, exception]) => {
    const name = names.get(id);
    if (!name) return [];
    return (Object.entries(exception) as [SectionKey, unknown][]).map(([key, value]) => ({
      id,
      key,
      text: `${name} · ${labels.get(key) ?? key}: ${valueLabel(key, value)}`,
    }));
  });
  if (!chips.length) return null;
  return (
    <section className={styles.exceptions} aria-label="Section exceptions">
      <h3>Section exceptions</h3>
      <ul>
        {chips.map((chip) => (
          <li key={`${chip.id}:${chip.key}`} className={styles.exception}>
            <span>{chip.text}</span>
            <button
              type="button"
              aria-label={`Remove exception: ${chip.text}`}
              onClick={() => onRemove(chip.id, chip.key)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The settings for what was tapped (or opened from the summary), with a section scope. */
export function ElementView({
  title,
  groups,
  look,
  sectionLook,
  format,
  section,
  scope,
  hasException,
  onScope,
  onBack,
  onChange,
  onResetSection,
}: {
  title: string;
  groups: Groups;
  look: AnyLook;
  /** The look with this section's exceptions applied. */
  sectionLook: AnyLook;
  format: ExportFormat;
  /** Set when the tapped element belongs to a section whose exceptions can be edited here. */
  section: { id: string; name: string } | undefined;
  scope: 'all' | 'section';
  hasException: boolean;
  onScope: (scope: 'all' | 'section') => void;
  onBack: () => void;
  onChange: (key: string, value: unknown, gentle?: boolean) => void;
  onResetSection: () => void;
}) {
  const controls = groups.flatMap((group) => group.controls);
  const scoped = Boolean(section) && controls.some((control) => isSectionKey(control.key));
  const only = scoped && scope === 'section';
  const shown = only ? controls.filter((control) => isSectionKey(control.key)) : controls;
  return (
    <>
      <div className={styles.crumb}>
        <button type="button" className={styles.back} onClick={onBack}>
          <ChevronLeft size={16} aria-hidden="true" /> All settings
        </button>
        <h2>{title}</h2>
      </div>
      {scoped && section && (
        <div className={`${styles.segment} ${styles.scope}`} role="group" aria-label="Apply to">
          <button
            type="button"
            className={styles.segmentItem}
            aria-pressed={!only}
            onClick={() => onScope('all')}
          >
            Every section
          </button>
          <button
            type="button"
            className={styles.segmentItem}
            aria-pressed={only}
            title={`Only ${section.name}`}
            onClick={() => onScope('section')}
          >
            Only {section.name}
          </button>
        </div>
      )}
      <div className={styles.controls}>
        {shown.map((control) => (
          <ControlRow
            key={control.key as string}
            control={control}
            look={only ? sectionLook : look}
            format={format}
            onChange={onChange}
          />
        ))}
      </div>
      {only && section && (
        <p className={styles.scopeNote}>
          Sizes and styles always apply to every section.
          {hasException && (
            <>
              {' '}
              <button type="button" className={styles.link} onClick={onResetSection}>
                Reset this section
              </button>
            </>
          )}
        </p>
      )}
    </>
  );
}

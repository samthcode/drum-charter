'use client';

import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Ellipsis, X } from 'lucide-react';
import type { ExportFormat } from '@/lib/export';
import type { Page } from '@/lib/print/display';
import {
  SECTION_KEYS,
  groupSummary,
  pageSummary,
  valueLabel,
  type ChartLook,
  type Control,
  type ControlGroup,
  type ScoreLook,
  type SectionException,
  type SectionKey,
} from '@/lib/print/look';
import { PillHeroButton } from './pill-dock';
import { PrintPage } from './print-page';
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
  const dim = dimmed(control, format);
  if (control.type === 'swatch' && control.when && !control.when(look)) return null;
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
          <div className={styles.segment} role="group" aria-labelledby={labelId}>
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
  onManage,
}: {
  presets: readonly Preset[];
  current: Preset;
  defaultId: string | undefined;
  dirty: boolean;
  onPick: (id: string) => void;
  onRevert: () => void;
  onSave: () => void;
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
        {dirty && (
          <>
            <button type="button" className={styles.link} onClick={onRevert}>
              Revert
            </button>
            <button type="button" className={styles.link} onClick={onSave}>
              {current.mine ? 'Save' : 'Save as new'}
            </button>
          </>
        )}
        <button
          type="button"
          className={styles.iconLink}
          aria-label={`Manage preset ${current.name}`}
          title="Manage preset"
          onClick={onManage}
        >
          <Ellipsis size={18} aria-hidden="true" />
        </button>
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
            <span className={styles.thumb} aria-hidden="true">
              {preset.thumb && <PrintPage page={preset.thumb} label="" />}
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

/** Rename, make default and delete, for the preset in use. */
export function PresetSheet({
  preset,
  isDefault,
  canDefault,
  onClose,
  onRename,
  onDefault,
  onDelete,
}: {
  preset: Preset;
  isDefault: boolean;
  /** Whether this preset can be made (or stop being) the default; the fallback always is. */
  canDefault: 'yes' | 'fallback' | 'no';
  onClose: () => void;
  onRename: (name: string) => void;
  onDefault: (on: boolean) => void;
  onDelete: () => void;
}) {
  const sheetRef = useRef<PillSheetHandle>(null);
  const formId = useId();
  const defaultId = useId();
  const [name, setName] = useState(preset.name);
  const trimmed = name.trim();
  return (
    <PillSheet
      sheetRef={sheetRef}
      title={preset.mine ? 'Preset' : preset.name}
      subtitle={preset.mine ? undefined : 'Built-in preset'}
      onClose={onClose}
      closeLabel="Close"
      initialFocus={preset.mine ? 'input' : undefined}
      actions={
        preset.mine ? (
          <PillHeroButton type="submit" form={formId} disabled={!trimmed}>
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
          if (!trimmed) return;
          if (trimmed !== preset.name) onRename(trimmed);
          sheetRef.current?.close({ bump: true });
        }}
      >
        {preset.mine && (
          <Field label="Name">
            <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
        {canDefault !== 'no' && (
          <div className={styles.control}>
            <span id={defaultId} className={styles.controlLabel}>
              Use for new exports
              <small>
                {canDefault === 'fallback'
                  ? 'Unless you choose another preset, charts and setlists start from it.'
                  : 'Charts and setlists you haven’t styled yet start from it.'}
              </small>
            </span>
            <Switch
              checked={isDefault}
              disabled={canDefault === 'fallback'}
              aria-labelledby={defaultId}
              onChange={onDefault}
            />
          </div>
        )}
        {preset.mine && (
          <button
            type="button"
            className={styles.danger}
            onClick={() => sheetRef.current?.close({ swap: true, onAfterClose: onDelete })}
          >
            Delete preset
          </button>
        )}
      </form>
    </PillSheet>
  );
}

export type Selection = { el: Page['hits'][number]['el']; section?: { id: string; name: string } };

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
                Reset {section.name}
              </button>
            </>
          )}
        </p>
      )}
    </>
  );
}

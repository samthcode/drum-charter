'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  MAX_PRESETS,
  PRESET_NAME_MAX,
  SETTINGS_GROUPS,
  activePreset,
  nextPreset,
  presetInUse,
  presetValues,
  restorePreset,
  type Preferences,
  type SettingsGroup,
  type SettingsPreset,
} from '@/lib/preferences-core';
import { groupSummary, settingsPageTitle } from '@/lib/settings-catalogue';
import { uid } from '@/lib/uid';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { useDiscardGuard } from './discard-guard';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillActionGroup, PillHeroButton, SUCCESS_CLOSE_MS } from './pill-dock';
import checkbox from './checkbox.module.css';

const DEFAULT_GROUPS: readonly SettingsGroup[] = ['sheet', 'colours', 'click', 'gig'];

/** A preset name short enough for a toast on a phone, cut at a word where it can be. */
function toastName(name: string): string {
  if (name.length <= 14) return name;
  const cut = name.slice(0, 14);
  const space = cut.lastIndexOf(' ');
  return `${(space > 5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// The last preset applied, kept for the session so its edited state survives moving between
// Settings pages (each page is its own route), and an Undo after leaving the page still lands.
let sessionLastId: string | null = null;
const lastIdListeners = new Set<() => void>();
function setLastId(id: string | null) {
  sessionLastId = id;
  for (const listener of lastIdListeners) listener();
}
function subscribeLastId(listener: () => void) {
  lastIdListeners.add(listener);
  return () => lastIdListeners.delete(listener);
}

/**
 * Applying and stepping through presets, each with one Undo. The last applied preset leads
 * while it stays in use, because presets covering different pages can be in use together.
 */
export function usePresets() {
  const { prefs, updatePrefs } = usePreferences();
  const { showToast } = useToast();
  const lastId = useSyncExternalStore(
    subscribeLastId,
    () => sessionLastId,
    () => null,
  );
  // Once a setting the last applied preset holds changes, it leads as edited (its Edit saves
  // the change), even while another preset still matches; that one keeps its in-use dot.
  const last = prefs.presets.find((preset) => preset.id === lastId) ?? null;
  const edited = last && !presetInUse(prefs, last) ? last : null;
  const active = edited ? null : activePreset(prefs, lastId);

  function apply(preset: SettingsPreset) {
    const previousId = lastId;
    setLastId(preset.id);
    // Already in use: nothing changes, but the toast names it in place of an older Undo.
    if (presetInUse(prefs, preset)) return showToast(toastName(preset.name));
    const before = Object.fromEntries(
      Object.keys(preset.values).map((key) => [
        key,
        structuredClone(prefs[key as keyof Preferences]),
      ]),
    ) as Partial<Preferences>;
    updatePrefs(preset.values);
    // The tick and the bar above say it is applied; the name alone keeps one line on phones.
    showToast(toastName(preset.name), {
      action: {
        label: 'Undo',
        onClick: () => {
          updatePrefs(before);
          setLastId(previousId);
        },
      },
    });
  }

  /** Swipe order: the next (1) or previous (-1) preset, wrapping round. */
  function step(direction: 1 | -1) {
    const next = nextPreset(prefs, lastId, direction);
    if (!next) return;
    if (next === active) {
      showToast('Save another preset to switch between them', { tone: 'notice' });
      return;
    }
    apply(next);
  }

  return {
    presets: prefs.presets,
    active,
    edited,
    apply,
    step,
    inUse: (preset: SettingsPreset) => presetInUse(prefs, preset),
  };
}

type PresetController = ReturnType<typeof usePresets>;

const DOT_KEYS: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/** Under the specimen: which preset is showing, one dot per preset, and Save. */
export function PresetBar({
  controller,
  onEdit,
  onNew,
}: {
  controller: PresetController;
  onEdit: (preset: SettingsPreset) => void;
  onNew: () => void;
}) {
  const { presets, active, edited, apply, inUse } = controller;
  const { showToast } = useToast();
  const none = presets.length === 0;
  const full = presets.length >= MAX_PRESETS;
  // Roving focus, as in a toolbar: arrows move the one tab stop, nothing applies. The stop
  // returns to the preset in use whenever that changes.
  const [roving, setRoving] = useState<{ id: string; activeId: string | null } | null>(null);
  const tabStop =
    roving && roving.activeId === (active?.id ?? null) && presets.some((p) => p.id === roving.id)
      ? roving.id
      : (active ?? presets[0])?.id;

  // Applying a lone preset hides its dot, so focus moves to its name rather than the page.
  const editRef = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef(false);
  useEffect(() => {
    if (!focusEdit.current || !active) return;
    focusEdit.current = false;
    editRef.current?.focus();
  }, [active]);

  function moveBetweenDots(event: KeyboardEvent<HTMLDivElement>) {
    const move = DOT_KEYS[event.key];
    if (!move) return;
    const dots = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const index = dots.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = move(index, dots.length);
    setRoving({ id: presets[next].id, activeId: active?.id ?? null });
    dots[next].focus();
  }
  return (
    <div className="settings-presets" id="setting-presets">
      <div className="settings-presets-current">
        <span className="settings-presets-kicker">{none ? 'Presets' : 'Preset'}</span>
        {active ? (
          <button
            ref={editRef}
            type="button"
            className="settings-presets-name"
            aria-label={`Edit preset ${active.name}`}
            onClick={() => onEdit(active)}
          >
            <span>{active.name}</span>
            <Pencil size={13} aria-hidden="true" />
          </button>
        ) : edited ? (
          <button
            type="button"
            className="settings-presets-name"
            aria-label={`Update preset ${edited.name} with these settings`}
            onClick={() => onEdit(edited)}
          >
            <span>{edited.name}</span>
            <span className="settings-presets-edited">edited</span>
            <Pencil size={13} aria-hidden="true" />
          </button>
        ) : (
          <span className="settings-presets-name" data-muted="true">
            {none ? 'None saved' : 'Custom'}
          </span>
        )}
      </div>
      <button
        type="button"
        className="settings-presets-add"
        data-labelled={none || undefined}
        aria-label={none ? undefined : 'Save as a new preset'}
        aria-disabled={full || undefined}
        title={full ? `You can keep up to ${MAX_PRESETS} presets` : 'Save as a new preset'}
        onClick={() =>
          full
            ? showToast(`Up to ${MAX_PRESETS} presets. Delete one first.`, {
                tone: 'notice',
              })
            : onNew()
        }
      >
        <Plus size={16} aria-hidden="true" />
        {none && <span>Save as preset</span>}
      </button>
      {/* One tab stop; arrow keys move between dots. A lone preset in use needs no dot, but
          keeps its row so nothing below moves as it goes in and out of use. */}
      {!none && (
        <div
          className="settings-presets-dots"
          role="toolbar"
          aria-label="Presets"
          hidden={presets.length === 1 && Boolean(active)}
          onKeyDown={moveBetweenDots}
        >
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              tabIndex={preset.id === tabStop ? 0 : -1}
              aria-label={
                preset === active
                  ? `${preset.name}, in use. Edit`
                  : `Use ${preset.name}${inUse(preset) ? ', in use' : ''}`
              }
              aria-current={preset === active || undefined}
              data-in-use={inUse(preset) || undefined}
              title={preset.name}
              onClick={() => {
                if (preset === active) return onEdit(preset);
                focusEdit.current = presets.length === 1;
                apply(preset);
              }}
            >
              <span />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Save the current settings as a preset (or update one), choosing which pages it covers. */
export function PresetSheet({
  preset,
  onClose,
}: {
  preset: SettingsPreset | null;
  onClose: () => void;
}) {
  const { prefs, setPref, updatePrefs } = usePreferences();
  const { showToast } = useToast();
  const formId = useId();
  const [name, setName] = useState(preset?.name ?? '');
  const [groups, setGroups] = useState<SettingsGroup[]>(
    preset ? [...preset.groups] : [...DEFAULT_GROUPS],
  );
  const problemId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  // Once saved, the sheet closes over the new list: its own name is no longer a duplicate.
  const [done, setDone] = useState(false);
  // Deleting the last preset takes its Edit button, where focus would return, with it: Save as
  // preset is then the nearest control.
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        document.querySelector<HTMLElement>('.settings-presets-add')?.focus();
      });
    },
    [],
  );
  const trimmed = name.trim();
  const duplicate = prefs.presets.some(
    (item) => item.id !== preset?.id && item.name.toLowerCase() === trimmed.toLowerCase(),
  );
  const full = !preset && prefs.presets.length >= MAX_PRESETS;
  const problem = done
    ? ''
    : full
      ? `You can keep up to ${MAX_PRESETS} presets.`
      : duplicate
        ? `You already have a preset called ${trimmed}.`
        : '';
  const ready = Boolean(trimmed) && groups.length > 0 && !problem;

  const discard = useDiscardGuard({
    dirty: !done && trimmed !== (preset?.name ?? ''),
    sheet: sheetRef,
    what: preset ? 'The new name will be lost.' : 'This preset has not been saved yet.',
  });

  function toggle(group: SettingsGroup, on: boolean) {
    setGroups((current) =>
      SETTINGS_GROUPS.filter((item) => (item === group ? on : current.includes(item))),
    );
  }

  function save() {
    if (!ready || done) return;
    setDone(true);
    const next: SettingsPreset = {
      id: preset?.id ?? uid(),
      name: trimmed,
      groups,
      values: presetValues(prefs, groups),
    };
    setPref(
      'presets',
      preset
        ? prefs.presets.map((item) => (item.id === preset.id ? next : item))
        : [...prefs.presets, next],
    );
    // The toast follows the closing sheet into the dock's shelf.
    const message = `${preset ? 'Updated' : 'Saved'} ${toastName(trimmed)}`;
    sheetRef.current?.close({
      flashDelayMs: SUCCESS_CLOSE_MS,
      onAfterClose: () => showToast(message),
    });
  }

  function remove() {
    if (!preset || done) return;
    const index = prefs.presets.findIndex((item) => item.id === preset.id);
    setPref(
      'presets',
      prefs.presets.filter((item) => item.id !== preset.id),
    );
    setDone(true);
    sheetRef.current?.close({
      onAfterClose: () => {
        showToast(`Deleted ${toastName(preset.name)}`, {
          action: {
            label: 'Undo',
            onClick: () =>
              updatePrefs((current) => ({
                presets: restorePreset(current.presets, preset, index),
              })),
          },
        });
      },
    });
  }

  return (
    <>
      <PillSheet
        title={preset ? 'Edit preset' : 'Save as preset'}
        subtitle={
          preset
            ? 'Save replaces it with your current settings.'
            : 'Keeps your settings as they are now.'
        }
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        sheetRef={sheetRef}
        initialFocus="input[type='text']"
        actions={
          <>
            <span className="pill-sheet-context">
              {groups.length
                ? `${groups.length} of ${SETTINGS_GROUPS.length} pages`
                : 'Pick a page'}
            </span>
            <PillActionGroup>
              {preset && (
                <PillHeroButton
                  kind="danger"
                  iconOnly
                  aria-label={`Delete ${preset.name}`}
                  title={`Delete ${preset.name}`}
                  onClick={remove}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </PillHeroButton>
              )}
              <PillHeroButton
                type="submit"
                form={formId}
                icon={<Check size={15} />}
                succeeded={done}
                successLabel="Saved"
                disabled={!ready}
              >
                Save
              </PillHeroButton>
            </PillActionGroup>
          </>
        }
      >
        <form
          id={formId}
          className="settings-preset-form"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Field label="Name">
            <input
              type="text"
              value={name}
              maxLength={PRESET_NAME_MAX}
              placeholder="Dark stage"
              autoComplete="off"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? problemId : undefined}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          {problem && (
            <p className="settings-preset-problem" id={problemId} role="alert">
              {problem}
            </p>
          )}
          <fieldset className="settings-preset-groups">
            <legend>Includes</legend>
            {SETTINGS_GROUPS.map((group) => (
              <label key={group} className="settings-preset-group">
                <input
                  type="checkbox"
                  className={checkbox.checkbox}
                  checked={groups.includes(group)}
                  onChange={(event) => toggle(group, event.target.checked)}
                />
                <span>{settingsPageTitle(group)}</span>
                <span className="settings-preset-summary">{groupSummary(group, prefs)}</span>
              </label>
            ))}
          </fieldset>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

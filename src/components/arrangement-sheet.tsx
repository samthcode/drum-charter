'use client';

import { useId, useRef, useState } from 'react';
import { Check, Copy, Crown, FilePlus2, Plus } from 'lucide-react';
import {
  blankArrangement,
  chartDisplayNames,
  chartsForSong,
  chartSubstance,
  isAppGivenName,
  mainChart,
} from '@/lib/chart-names';
import { bpmLabel, pluralize } from '@/lib/format';
import { duplicateChart, uid, type Chart } from '@/lib/model-core';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { usePreferences } from './preferences';
import { ErrorMessage, Field, PillSheet, type PillSheetHandle } from './ui';
import { useWorkspace } from './workspace';

const BLANK = 'blank';

function contents(chart: Chart) {
  const sections = chart.content.sections.filter((section) => !section.candidate).length;
  return [
    bpmLabel(chart.content, ''),
    chart.content.meter,
    chartSubstance(chart) === 2
      ? pluralize(sections, 'section')
      : chartSubstance(chart) === 1
        ? 'Lyrics only'
        : 'Empty',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The one way to add an arrangement: blank, or a copy of one the song has. It says which before
 * you create it, then opens the result. `copyOf` starts on that arrangement.
 */
export function NewArrangementSheet({
  songId,
  copyOf,
  onClose,
}: {
  songId: string;
  copyOf?: string;
  onClose: () => void;
}) {
  const { library: live, mutate } = useWorkspace();
  // As it was on opening, so the sheet holds still while it closes on what it just added.
  const [library] = useState(live);
  const { prefs } = usePreferences();
  const router = useRouter();
  const formId = useId();
  const labels = chartDisplayNames(library.charts);
  const song = library.songs.find((item) => item.id === songId);
  const charts = chartsForSong(library.charts, songId);
  const main = song && mainChart(charts, song);
  const [source, setSource] = useState(() => {
    const usable = charts.find((chart) => chart.id === copyOf) ?? main;
    return usable && (copyOf || chartSubstance(usable)) ? usable.id : BLANK;
  });
  const original = charts.find((chart) => chart.id === source);
  const suggested = !charts.length
    ? 'Main chart'
    : original && !isAppGivenName(original.content.name)
      ? `${original.content.name} copy`.slice(0, 300)
      : `Arrangement ${charts.length + 1}`;
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? suggested;
  const [error, setError] = useState('');
  const sheetRef = useRef<PillSheetHandle>(null);
  const discard = useDiscardGuard({
    dirty: Boolean(typed?.trim()),
    sheet: sheetRef,
    what: 'The new name will be lost.',
  });

  function create() {
    const value = name.trim();
    if (!value) return;
    const id = uid();
    try {
      mutate((current) => {
        const owner = current.songs.find((item) => item.id === songId);
        if (!owner) throw new Error('This song is no longer available.');
        const copied = current.charts.find((chart) => chart.id === source);
        if (source !== BLANK && !copied)
          throw new Error('That arrangement is no longer available. Choose another to start from.');
        const chart = copied
          ? duplicateChart(copied, value)
          : blankArrangement(current, owner, prefs.autoFetchPreview);
        chart.id = id;
        chart.content.name = value;
        // A numbered name stays numbered in order until the person gives one of their own.
        chart.automaticName =
          typed !== null || !isAppGivenName(value)
            ? 'custom'
            : charts.length
              ? 'arrangement'
              : 'main';
        current.charts.unshift(chart);
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This arrangement could not be created.');
      return;
    }
    sheetRef.current?.close({
      bump: true,
      onAfterClose: () => router.push(`/charts/${id}/edit`),
    });
  }

  const options = [
    {
      value: BLANK,
      label: 'Blank',
      detail: main ? 'Keeps the tempo and time signature' : '',
      icon: <FilePlus2 size={16} aria-hidden="true" />,
    },
    ...charts.map((chart) => ({
      value: chart.id,
      label: `Copy of ${labels.get(chart.id)}`,
      detail: contents(chart),
      icon:
        chart === main && charts.length > 1 ? (
          <Crown size={16} aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        ),
    })),
  ];

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="New arrangement"
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Cancel"
        initialFocus={charts.length ? "[aria-pressed='true']" : 'input'}
        actions={
          <>
            <span className="pill-sheet-context">
              {source === BLANK
                ? 'Starts blank'
                : `Copies ${labels.get(source) ?? 'an arrangement'}`}
            </span>
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Plus size={15} />}
              disabled={!name.trim()}
            >
              Create
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          {charts.length > 0 && (
            <div className="field" role="group" aria-labelledby={`${formId}-from`}>
              <span className="field-label" id={`${formId}-from`}>
                Start from
              </span>
              <div className="choice-drawer-list">
                {options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="choice-drawer-option"
                    aria-pressed={option.value === source}
                    onClick={() => {
                      setSource(option.value);
                      setError('');
                    }}
                  >
                    <span className="choice-drawer-leading">{option.icon}</span>
                    <span className="surface-copy">
                      <span>{option.label}</span>
                      {option.detail && <small>{option.detail}</small>}
                    </span>
                    {option.value === source && <Check size={16} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Field label="Arrangement name">
            <input
              value={name}
              maxLength={300}
              required
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setTyped(event.target.value);
                setError('');
              }}
            />
          </Field>
          <ErrorMessage>{error}</ErrorMessage>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

export function RenameArrangementSheet({
  chartId,
  onClose,
  onSaved,
}: {
  chartId: string;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { library, mutate } = useWorkspace();
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const stored = library.charts.find((chart) => chart.id === chartId)?.content.name ?? '';
  const [name, setName] = useState(stored);
  const [error, setError] = useState('');
  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && name.trim() !== stored,
    sheet: sheetRef,
    what: 'The new name will be lost.',
  });

  function save() {
    const value = name.trim();
    if (!value || saveFlash.succeeded) return;
    try {
      mutate((current) => {
        const chart = current.charts.find((item) => item.id === chartId);
        if (!chart) throw new Error('This arrangement is no longer available.');
        chart.content.name = value;
        chart.automaticName = 'custom';
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This arrangement could not be saved.');
      return;
    }
    saveFlash.trigger();
    sheetRef.current?.close({
      bump: true,
      flashDelayMs: SUCCESS_CLOSE_MS,
      onAfterClose: () => onSaved(value),
    });
  }

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="Rename arrangement"
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Cancel"
        initialFocus="input"
        actions={
          <>
            <span className="pill-sheet-context">Rename arrangement</span>
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Check size={15} />}
              succeeded={saveFlash.succeeded}
              successLabel="Saved"
              disabled={!name.trim()}
            >
              Save
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Field label="Arrangement name">
            <input
              value={name}
              maxLength={300}
              required
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </Field>
          <ErrorMessage>{error}</ErrorMessage>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

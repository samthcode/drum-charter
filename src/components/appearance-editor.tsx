'use client';

import { useId, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import workspacePage from './workspace-page.module.css';
import { ChartNotFound } from './not-found';
import { Check, Palette, RotateCcw, Save, Trash2 } from 'lucide-react';
import { defaultAppearance, paperContrast, type ChartAppearance } from '@/lib/appearance';
import { profilesEqual, saveLook, starterLooks } from '@/lib/chart-looks';
import { defaultProfile, type ExportProfile, type Role } from '@/lib/model';
import { buildRenderDocument, type RenderDocument } from '@/lib/render';
import { newChart, newSection, newSong } from '@/lib/model';
import { ChartDocument } from './document';
import { ProfileControls } from './profile-controls';
import { SelectField } from './select';
import { Button, ErrorMessage, Field } from './ui';
import { useWorkspace } from './workspace';
import checkbox from './checkbox.module.css';
import styles from './appearance-editor.module.css';

const visibility = [
  ['showSectionTitles', 'Section names'],
  ['showSectionNumbers', 'Section numbers'],
  ['showBarCounts', 'Bar counts'],
  ['showSectionTempo', 'Section BPM & meter'],
  ['showLyrics', 'Lyric cues (including section overrides)'],
  ['showPickups', 'Pickups / count-ins'],
  ['showChanges', 'Changes within sections'],
  ['showArtist', 'Artist name'],
  ['showSubtitle', 'Chart name'],
  ['showFooter', 'DrumCharter footer'],
] as const;

function exampleDocument(profile: ExportProfile, role: Role): RenderDocument {
  const song = newSong('The next downbeat', 'Your band');
  const chart = newChart(song.id, undefined, profile);
  chart.content.bpm = 112;
  chart.content.notes = 'Keep it relaxed. Leave room for the vocal.';
  const section = newSection(
    role === 'verse' ? 'Verse 1' : role === 'chorus' ? 'Chorus 1' : 'Bridge',
    role,
    [
      {
        id: 'sample-line-1',
        text: 'Follow the lights all the way back home',
        stanza: 0,
        time: null,
      },
      { id: 'sample-line-2', text: 'We’ve got another song in our bones', stanza: 0, time: null },
      { id: 'sample-line-3', text: 'Let the rhythm carry us on', stanza: 0, time: null },
    ],
  );
  section.id = 'sample-section';
  section.bars = 16;
  section.pickup = 'Two clicks, then a snare flam';
  section.notes = 'Open hats. Push the backbeat. Big fill into the next section.';
  section.cueIds = ['sample-line-1'];
  section.changes = [
    { id: 'sample-change', bar: 9, bpm: null, meter: '', note: 'Half-time. Build for 8 bars.' },
  ];
  chart.content.sections = [section];
  return buildRenderDocument(song, chart.content);
}

export function ChartLookButton({
  defaultMode = false,
  disabled = false,
}: {
  defaultMode?: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  return (
    <Button
      className="no-print"
      disabled={disabled}
      onClick={() =>
        router.push(defaultMode ? '/settings/look' : path.replace(/\/(edit|export)$/, '/look'))
      }
    >
      <Palette size={16} />
      {defaultMode ? 'Edit default chart look' : 'Customize chart look'}
    </Button>
  );
}

export function ChartLookView({ id }: { id?: string }) {
  const { library, editChart, mutate } = useWorkspace();
  const router = useRouter();
  const chart = library.charts.find((item) => item.id === id);
  if (id && !chart) return <ChartNotFound />;
  return (
    <AppearanceEditor
      profile={chart?.content.profile ?? library.looks?.defaultProfile ?? defaultProfile()}
      defaultMode={!id}
      onClose={() => router.push(id ? `/charts/${id}/export` : '/settings')}
      onChange={(profile) => {
        if (id)
          editChart(id, (current) => {
            current.content.profile = profile;
          });
        else
          mutate((lib) => {
            lib.looks ??= { defaultProfile: null, presets: [] };
            lib.looks.defaultProfile = profile;
          });
      }}
    />
  );
}

function AppearanceEditor({
  profile,
  onChange,
  defaultMode,
  onClose,
}: {
  profile: ExportProfile;
  onChange: (profile: ExportProfile) => void;
  defaultMode: boolean;
  onClose: () => void;
}) {
  const { library, mutate, status, error: storageError } = useWorkspace();
  const [draft, setDraft] = useState(() => structuredClone(profile));
  const [tab, setTab] = useState('style');
  const [sample, setSample] = useState('chorus');
  const [fullExample, setFullExample] = useState(false);
  const [name, setName] = useState('');
  const [selectedPreset, setSelectedPreset] = useState('');
  const [rename, setRename] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [deletePreset, setDeletePreset] = useState(false);
  const tabId = useId();
  const appearance = draft.appearance ?? defaultAppearance();
  const presets = library.looks?.presets ?? [];
  const selected = presets.find((preset) => preset.id === selectedPreset);
  const update = (patch: Partial<ExportProfile>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const updateAppearance = (patch: Partial<ChartAppearance>) =>
    setDraft((current) => ({
      ...current,
      appearance: { ...defaultAppearance(), ...current.appearance, ...patch },
    }));
  const preview = exampleDocument(draft, sample as Role);
  const matchedStarter = starterLooks.find((preset) => profilesEqual(preset.profile, draft));
  const defaultMatches =
    !!library.looks?.defaultProfile && profilesEqual(library.looks.defaultProfile, draft);

  function savePreset() {
    try {
      let savedId = '';
      mutate((lib) => {
        savedId = saveLook(lib, name, draft);
      });
      setSelectedPreset(savedId);
      setRename(name.trim());
      setName('');
      setError('');
      setMessage('Preset added to your library. You can use it on any chart.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save preset.');
    }
  }

  return (
    <section
      className={`${workspacePage.studio} ${styles.editor}`}
      aria-label="Chart look"
      data-select-scope
    >
      <header className={styles.pageHeading}>
        <h1>Chart look</h1>
        <p>Keep your example in view while you fine-tune the details.</p>
      </header>

      <div className={styles.layout}>
        <div className={styles.previewColumn}>
          <div className={styles.previewToolbar}>
            <SelectField
              label="Example section"
              value={sample}
              onChange={setSample}
              options={[
                { value: 'chorus', label: 'Chorus' },
                { value: 'verse', label: 'Verse' },
                { value: 'bridge', label: 'Bridge' },
              ]}
            />
            <span className={styles.live}>
              <span /> Live example
            </span>
          </div>
          <Button
            className={styles.exampleToggle}
            aria-pressed={fullExample}
            onClick={() => setFullExample(!fullExample)}
          >
            {fullExample ? 'Show section only' : 'Show full example'}
          </Button>
          <ExamplePreview document={preview} full={fullExample} />
          <p className={styles.caption}>
            Original sample lyrics. The same styling is used in your preview and PDF.
          </p>
          {appearance.colors !== 'none' && paperContrast(appearance.ink) < 4.5 && (
            <p className="warning-text">
              This ink may be hard to read on white paper. Choose a darker ink for more contrast.
            </p>
          )}
        </div>
        <div className={styles.controlColumn}>
          <div className={styles.tabs} role="tablist" aria-label="Chart look controls">
            {[
              ['style', 'Look'],
              ['sizes', 'Sizes & space'],
              ['content', 'Show & hide'],
              ['presets', 'Presets'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                data-look-tab
                role="tab"
                id={`${tabId}-${key}`}
                aria-selected={tab === key}
                aria-controls={`${tabId}-panel-${key}`}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={(event) => {
                  const keys = ['style', 'sizes', 'content', 'presets'];
                  let index = keys.indexOf(tab);
                  if (event.key === 'ArrowRight') index = (index + 1) % keys.length;
                  else if (event.key === 'ArrowLeft')
                    index = (index + keys.length - 1) % keys.length;
                  else if (event.key === 'Home') index = 0;
                  else if (event.key === 'End') index = keys.length - 1;
                  else return;
                  event.preventDefault();
                  setTab(keys[index]);
                  window.document.getElementById(`${tabId}-${keys[index]}`)?.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className={styles.controls}
            role="tabpanel"
            id={`${tabId}-panel-${tab}`}
            aria-labelledby={`${tabId}-${tab}`}
            tabIndex={0}
          >
            {tab === 'style' && (
              <>
                <h3>Start with a look</h3>
                <div className={styles.starters}>
                  {starterLooks.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      aria-pressed={matchedStarter?.id === preset.id}
                      onClick={() => {
                        setDraft(structuredClone(preset.profile));
                        setMessage(`${preset.name} loaded into the example.`);
                      }}
                    >
                      <strong>{preset.name}</strong>
                      <span>{preset.description}</span>
                    </button>
                  ))}
                </div>
                <h3>Type & color</h3>
                <SelectField
                  label="Typeface"
                  value={appearance.font}
                  onChange={(font) => updateAppearance({ font: font as ChartAppearance['font'] })}
                  options={[
                    { value: 'sans', label: 'Sans · clear & familiar' },
                    { value: 'serif', label: 'Serif · session notebook' },
                    { value: 'mono', label: 'Monospace · even rhythm' },
                  ]}
                />
                <SelectField
                  label="Chart colors"
                  value={appearance.colors}
                  onChange={(colors) =>
                    updateAppearance({ colors: colors as ChartAppearance['colors'] })
                  }
                  options={[
                    { value: 'roles', label: 'Different colors by section type' },
                    { value: 'accent', label: 'One accent for every section' },
                    { value: 'none', label: 'Monochrome · printer friendly' },
                  ]}
                />
                <div className={styles.colors}>
                  <ColorField
                    label="Ink color"
                    value={appearance.ink}
                    onChange={(ink) => updateAppearance({ ink })}
                    disabled={appearance.colors === 'none'}
                  />
                  <ColorField
                    label="Accent color"
                    value={appearance.accent}
                    onChange={(accent) => updateAppearance({ accent })}
                    disabled={appearance.colors === 'none'}
                  />
                </div>
                <Range
                  label="Section tint"
                  value={appearance.tint}
                  min={0}
                  max={24}
                  unit="%"
                  onChange={(tint) => updateAppearance({ tint })}
                />
                <SelectField
                  label="Heading case"
                  value={appearance.headingCase}
                  onChange={(headingCase) =>
                    updateAppearance({
                      headingCase: headingCase as ChartAppearance['headingCase'],
                    })
                  }
                  options={[
                    { value: 'uppercase', label: 'Uppercase' },
                    { value: 'sentence', label: 'As written' },
                  ]}
                />
                <SelectField
                  label="Count placement"
                  value={appearance.layout}
                  onChange={(layout) =>
                    updateAppearance({ layout: layout as ChartAppearance['layout'] })
                  }
                  options={[
                    { value: 'inline', label: 'Alongside section name' },
                    { value: 'stacked', label: 'Below section name' },
                  ]}
                />
                <SelectField
                  label="Section heading treatment"
                  value={draft.sectionStyle}
                  onChange={(value) =>
                    update({ sectionStyle: value as ExportProfile['sectionStyle'] })
                  }
                  options={[
                    { value: 'rule', label: 'Heading with a rule' },
                    { value: 'solid', label: 'Padded heading' },
                    { value: 'plain', label: 'Plain heading' },
                  ]}
                />
              </>
            )}
            {tab === 'sizes' && (
              <>
                <h3>Give the important bits more room</h3>
                <Range
                  label="Base font size"
                  value={draft.fontSize}
                  min={10}
                  max={20}
                  unit=" pt"
                  onChange={(fontSize) => update({ fontSize })}
                />
                {(
                  [
                    ['titleScale', 'Song title size', 240],
                    ['headingScale', 'Section name size', 240],
                    ['countScale', 'Bar count size', 300],
                    ['lyricScale', 'Lyric cue size', 240],
                    ['noteScale', 'Performance note size', 240],
                    ['detailScale', 'BPM, pickup & change size', 240],
                  ] as const
                ).map(([key, label, max]) => (
                  <Range
                    key={key}
                    label={label}
                    value={appearance[key]}
                    min={60}
                    max={max}
                    step={5}
                    unit="%"
                    onChange={(value) => updateAppearance({ [key]: value })}
                  />
                ))}
                <h3>Space & structure</h3>
                <Range
                  label="Section padding"
                  value={appearance.padding}
                  min={4}
                  max={28}
                  unit=" px"
                  onChange={(padding) => updateAppearance({ padding })}
                />
                <Range
                  label="Space between sections"
                  value={appearance.gap}
                  min={0}
                  max={32}
                  unit=" px"
                  onChange={(gap) => updateAppearance({ gap })}
                />
                <Range
                  label="Line height"
                  value={appearance.lineHeight}
                  min={1}
                  max={2}
                  step={0.05}
                  unit="×"
                  onChange={(lineHeight) => updateAppearance({ lineHeight })}
                />
                <Range
                  label="Heading rule weight"
                  value={appearance.ruleWidth}
                  min={0}
                  max={4}
                  unit=" px"
                  onChange={(ruleWidth) => updateAppearance({ ruleWidth })}
                />
                <Range
                  label="Section corner radius"
                  value={appearance.radius}
                  min={0}
                  max={16}
                  unit=" px"
                  onChange={(radius) => updateAppearance({ radius })}
                />
              </>
            )}
            {tab === 'content' && (
              <>
                <h3>Only what you need on the stand</h3>
                <p className="small muted">
                  Hide a part without deleting anything from your chart. These choices also apply to
                  text exports.
                </p>
                <div className={styles.visibility}>
                  {visibility.map(([key, label]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        className={checkbox.checkbox}
                        checked={appearance[key]}
                        onChange={(event) => updateAppearance({ [key]: event.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <details className={styles.documentSettings} open>
                  <summary>Document & lyric settings</summary>
                  <ProfileControls profile={draft} onChange={update} />
                </details>
                <p className="small muted">
                  Review warnings and source attribution stay visible when needed.
                </p>
              </>
            )}
            {tab === 'presets' && (
              <>
                <div className={styles.defaultBox}>
                  <strong>
                    {defaultMatches
                      ? 'Your default for new charts'
                      : 'Take this look to your next chart'}
                  </strong>
                  <p>
                    New charts can start with this exact look. Existing charts and saved versions
                    keep their settings.
                  </p>
                  <Button
                    disabled={defaultMatches}
                    onClick={() => {
                      mutate((lib) => {
                        lib.looks ??= { defaultProfile: null, presets: [] };
                        lib.looks.defaultProfile = structuredClone(draft);
                      });
                      setMessage(
                        defaultMode
                          ? 'Default updated for new charts.'
                          : 'Default updated for new charts. Apply this look to update the current chart too.',
                      );
                    }}
                  >
                    {defaultMatches ? <Check size={15} /> : <Save size={15} />}
                    {defaultMatches ? 'Default selected' : 'Use for new charts'}
                  </Button>
                </div>
                <h3>Your saved looks</h3>
                <p className="small muted">
                  Presets store the whole look, including visibility, cue choices, paper, and
                  sizing. Saving presets or defaults takes effect immediately, even if you cancel
                  the chart edit. They’re saved on this device and included in backups.
                </p>
                <div className={styles.savePreset}>
                  <Field label="New preset name">
                    <input
                      maxLength={60}
                      placeholder="e.g. Friday night set"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          savePreset();
                        }
                      }}
                    />
                  </Field>
                  <Button disabled={!name.trim() || presets.length >= 100} onClick={savePreset}>
                    <Save size={15} />
                    Save new preset
                  </Button>
                </div>
                {presets.length ? (
                  <>
                    <SelectField
                      label="Saved preset"
                      value={selectedPreset}
                      onChange={(value) => {
                        setSelectedPreset(value);
                        setRename(presets.find((preset) => preset.id === value)?.name ?? '');
                        setDeletePreset(false);
                      }}
                      options={[
                        { value: '', label: 'Choose a saved look' },
                        ...presets.map((preset) => ({ value: preset.id, label: preset.name })),
                      ]}
                    />
                    {selected && (
                      <div className={styles.presetActions}>
                        <Button
                          onClick={() => {
                            setDraft(structuredClone(selected.profile));
                            setMessage(`${selected.name} loaded into the example.`);
                          }}
                        >
                          Load preset
                        </Button>
                        <Button
                          disabled={profilesEqual(selected.profile, draft)}
                          onClick={() => {
                            mutate((lib) => {
                              const target = lib.looks?.presets.find(
                                (preset) => preset.id === selected.id,
                              );
                              if (target) target.profile = structuredClone(draft);
                            });
                            setMessage(
                              `${selected.name} updated. Charts using an earlier copy keep their settings.`,
                            );
                          }}
                        >
                          Update preset with this look
                        </Button>
                        <Button kind="danger" onClick={() => setDeletePreset(true)}>
                          <Trash2 size={14} />
                          Delete preset
                        </Button>
                        {deletePreset && (
                          <div className={styles.confirm}>
                            <p>Delete “{selected.name}”? Your charts keep their appearance.</p>
                            <Button onClick={() => setDeletePreset(false)}>Keep preset</Button>
                            <Button
                              kind="danger"
                              onClick={() => {
                                mutate((lib) => {
                                  if (lib.looks)
                                    lib.looks.presets = lib.looks.presets.filter(
                                      (preset) => preset.id !== selected.id,
                                    );
                                });
                                setSelectedPreset('');
                                setDeletePreset(false);
                                setMessage('Preset deleted.');
                              }}
                            >
                              Confirm delete preset
                            </Button>
                          </div>
                        )}
                        <Field label="Preset name">
                          <input
                            maxLength={60}
                            value={rename}
                            onChange={(event) => setRename(event.target.value)}
                          />
                        </Field>
                        <Button
                          disabled={!rename.trim() || rename.trim() === selected.name}
                          onClick={() => {
                            const trimmed = rename.trim();
                            if (
                              presets.some(
                                (preset) =>
                                  preset.id !== selected.id &&
                                  preset.name.toLowerCase() === trimmed.toLowerCase(),
                              )
                            ) {
                              setError('That preset name is already in use.');
                              return;
                            }
                            mutate((lib) => {
                              const target = lib.looks?.presets.find(
                                (preset) => preset.id === selected.id,
                              );
                              if (target) target.name = trimmed;
                            });
                            setRename(trimmed);
                            setError('');
                            setMessage('Preset renamed.');
                          }}
                        >
                          Rename preset
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className={styles.empty}>
                    No saved looks yet. Name the look in your example to keep it for another chart.
                  </p>
                )}
                {library.looks?.defaultProfile && (
                  <Button
                    kind="ghost"
                    onClick={() => {
                      mutate((lib) => {
                        if (lib.looks) lib.looks.defaultProfile = null;
                      });
                      setMessage(
                        'New charts will start with the Classic look. Your presets are still saved.',
                      );
                    }}
                  >
                    Reset new-chart default to Classic
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <div className={styles.feedback}>
        <ErrorMessage>{error || storageError}</ErrorMessage>
        <p className={styles.message} role="status">
          {message}
        </p>
      </div>
      <div className={styles.footer}>
        <Button
          kind="ghost"
          onClick={() => {
            setDraft(defaultProfile());
            setMessage('Classic look restored in the example.');
          }}
        >
          <RotateCcw size={14} />
          Reset look
        </Button>
        <span className={styles.saveStatus}>
          {status === 'saved'
            ? 'Library saved on this device'
            : status === 'saving'
              ? 'Saving library…'
              : 'Check library save status'}
        </span>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          kind="primary"
          onClick={() => {
            onChange(structuredClone(draft));
            onClose();
          }}
        >
          {defaultMode ? 'Save default look' : 'Apply to chart'}
        </Button>
      </div>
    </section>
  );
}

function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className={styles.range}>
      <div>
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>
          {Number(value.toFixed(2))}
          {unit}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
  disabled: boolean;
}) {
  return (
    <Field label={label}>
      <input
        type="color"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function ExamplePreview({ document, full }: { document: RenderDocument; full: boolean }) {
  return (
    <div
      className={styles.sample}
      role="region"
      tabIndex={0}
      aria-label="Chart look example"
      data-full={full}
    >
      <div className={styles.sheet}>
        <ChartDocument document={document} />
      </div>
    </div>
  );
}

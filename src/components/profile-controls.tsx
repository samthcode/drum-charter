'use client';

import type { ExportProfile } from '@/lib/model';
import { Field } from './ui';
import checkboxStyles from './checkbox.module.css';
import { SelectField as ChoiceField } from './select';

export function ProfileControls({
  profile,
  onChange,
  disabled = false,
}: {
  profile: ExportProfile;
  onChange: (patch: Partial<ExportProfile>) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <ChoiceField
        label="Lyrics"
        value={profile.lyricMode}
        disabled={disabled}
        onChange={(value) => onChange({ lyricMode: value as ExportProfile['lyricMode'] })}
        options={[
          { value: 'all', label: 'All lyrics' },
          { value: 'opening', label: 'Opening cue per section' },
          { value: 'selected', label: 'Selected cues only' },
          { value: 'none', label: 'No lyrics' },
        ]}
      />
      {profile.lyricMode === 'opening' && (
        <Field label="Opening cue lines">
          <input
            type="number"
            min={1}
            max={8}
            value={profile.openingLines}
            onChange={(e) =>
              onChange({
                openingLines: Math.min(8, Math.max(1, Math.round(Number(e.target.value) || 1))),
              })
            }
          />
        </Field>
      )}
      <ChoiceField
        label="Song title highlighting"
        value={profile.titleStyle}
        disabled={disabled}
        onChange={(value) => onChange({ titleStyle: value as ExportProfile['titleStyle'] })}
        options={[
          { value: 'plain', label: 'Plain title' },
          { value: 'rule', label: 'Title rule' },
          { value: 'solid', label: 'Solid title highlight' },
        ]}
      />
      <ChoiceField
        label="Section highlighting"
        value={profile.sectionStyle}
        disabled={disabled}
        onChange={(value) => onChange({ sectionStyle: value as ExportProfile['sectionStyle'] })}
        options={[
          { value: 'rule', label: 'Bold title + rule' },
          { value: 'solid', label: 'Solid highlight' },
          { value: 'plain', label: 'Plain headings' },
        ]}
      />
      <div className="profile-checks">
        {(
          [
            ['showTitle', 'Include song title / artist'],
            ['showNotes', 'Include notes'],
            ['showMetadata', 'Include BPM, meter, and totals'],
          ] as const
        ).map(([key, label]) => (
          <label className="check-field" key={key}>
            <input
              type="checkbox"
              className={checkboxStyles.checkbox}
              checked={profile[key]}
              onChange={(e) => onChange({ [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="field-grid">
        <ChoiceField
          label="Paper size"
          value={profile.paper}
          disabled={disabled}
          onChange={(value) => onChange({ paper: value as ExportProfile['paper'] })}
          options={[
            { value: 'A4', label: 'A4' },
            { value: 'Letter', label: 'Letter' },
          ]}
        />
        <Field label="Font size (pt)">
          <input
            type="number"
            min={10}
            max={20}
            value={profile.fontSize}
            onChange={(e) =>
              onChange({
                fontSize: Math.min(20, Math.max(10, Math.round(Number(e.target.value) || 12))),
              })
            }
          />
        </Field>
      </div>
      <ChoiceField
        label="Spacing"
        value={profile.density}
        disabled={disabled}
        onChange={(value) =>
          onChange({
            density: value as ExportProfile['density'],
            ...(profile.appearance
              ? {
                  appearance: {
                    ...profile.appearance,
                    gap: value === 'compact' ? 9 : 14,
                    lineHeight: value === 'compact' ? 1.3 : 1.45,
                  },
                }
              : {}),
          })
        }
        options={[
          { value: 'comfortable', label: 'Comfortable' },
          { value: 'compact', label: 'Compact' },
        ]}
      />
      <p className="small muted">
        Section-level lyric choices override the document default. Choose individual cues in the
        editor.
      </p>
    </>
  );
}

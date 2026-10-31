'use client';

import { useId, useState } from 'react';
import { hasAutomaticSectionTitle, type Role, type Section } from '@/lib/model';
import { Button, Field } from './ui';
import { Select } from './select';

import { sectionTypeOptions } from './music-options';

export function SectionTypeField({
  section,
  label,
  displayLabel,
  onChange,
}: {
  section: Section;
  label: string;
  displayLabel?: string;
  onChange: (role: Role) => void;
}) {
  const id = useId();
  return (
    <Field label={displayLabel ?? label} inputId={id}>
      <Select
        id={id}
        ariaLabel={displayLabel ? label : undefined}
        value={section.role}
        options={sectionTypeOptions}
        onValueChange={(value) => onChange(value as Role)}
      />
    </Field>
  );
}

export function CustomSectionTitle({
  section,
  label,
  onChange,
}: {
  section: Section;
  label: string;
  onChange: (title: string) => void;
}) {
  const custom = !hasAutomaticSectionTitle(section);
  const [open, setOpen] = useState(custom);
  return (
    <details
      className="custom-section-title"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Custom title (optional)</summary>
      <Field
        label={label}
        hint="Leave blank to use the automatic title based on section type and order."
      >
        <input
          maxLength={300}
          value={custom ? section.name : ''}
          onChange={(event) => onChange(event.target.value)}
          placeholder={!custom ? section.name : ''}
        />
      </Field>
      {custom && (
        <Button kind="ghost" onClick={() => onChange('')}>
          Use automatic title
        </Button>
      )}
    </details>
  );
}

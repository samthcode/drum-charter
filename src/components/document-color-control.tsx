'use client';

import { SelectField } from './select';

/** Output-only appearance: does not modify saved charts or immutable versions. */
export function DocumentColorControl({
  monochrome,
  onChange,
}: {
  monochrome: boolean;
  onChange: (monochrome: boolean) => void;
}) {
  return (
    <SelectField
      label="Output colors"
      value={monochrome ? 'monochrome' : 'color'}
      onChange={(value) => onChange(value === 'monochrome')}
      options={[
        { value: 'color', label: 'Color · subtle section tints' },
        { value: 'monochrome', label: 'Monochrome · neutral backgrounds' },
      ]}
    />
  );
}

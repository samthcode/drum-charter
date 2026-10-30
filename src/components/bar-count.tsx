'use client';

import { Field, numeric } from './ui';

export function BarCountField({
  label,
  bars,
  onChange,
  className = '',
}: {
  label: string;
  bars: number | null;
  onChange: (bars: number | null) => void;
  className?: string;
}) {
  return (
    <Field label={label} className={className}>
      <input
        type="number"
        min={1}
        max={9999}
        step={1}
        placeholder="Unknown"
        value={bars ?? ''}
        onChange={(event) => onChange(numeric(event.target.value, 9999, true))}
      />
    </Field>
  );
}

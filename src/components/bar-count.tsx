'use client';

import { Field, numeric } from './ui';

export function BarCountField({
  label,
  displayLabel,
  bars,
  onChange,
  className = '',
}: {
  label: string;
  displayLabel?: string;
  bars: number | null;
  onChange: (bars: number | null) => void;
  className?: string;
}) {
  return (
    <Field label={displayLabel ?? label} className={className}>
      <input
        aria-label={displayLabel ? label : undefined}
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

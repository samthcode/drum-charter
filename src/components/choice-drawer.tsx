'use client';

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { PillSheet } from './ui';

export type DrawerChoice<T extends string> = {
  value: T;
  label: string;
  leading?: ReactNode;
};

/** Shared Living Pill option picker (used by MainChartControl and Sort fallback). */
export function ChoiceDrawer<T extends string>({
  title,
  groupLabel,
  hint,
  value,
  options,
  onSelect,
  onClose,
}: {
  title: string;
  groupLabel: string;
  hint?: string;
  value: T;
  options: readonly DrawerChoice<T>[];
  onSelect: (value: T) => void;
  onClose: () => void;
}) {
  return (
    <PillSheet title={title} subtitle={hint} onClose={onClose} initialFocus="[aria-pressed='true']">
      <div className="choice-drawer-list" role="group" aria-label={groupLabel}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              className="choice-drawer-option"
              aria-pressed={selected}
              onClick={() => {
                onSelect(option.value);
                onClose();
              }}
            >
              {option.leading !== undefined && (
                <span className="choice-drawer-leading">{option.leading}</span>
              )}
              <span>{option.label}</span>
              {selected && <Check size={16} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </PillSheet>
  );
}

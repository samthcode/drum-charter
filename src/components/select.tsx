'use client';

import { useCallback, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react-dom';
import { Check, ChevronDown } from 'lucide-react';
import styles from './select.module.css';
import { Field } from './ui';

export type SelectOption = { value: string; label: string; disabled?: boolean };

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} inputId={id}>
      <Select
        id={id}
        value={value}
        options={options}
        onValueChange={onChange}
        disabled={disabled}
      />
    </Field>
  );
}

/** Select-only listbox. Its menu inherits the nearest theme and stays inside native dialogs. */
export function Select({
  id,
  value,
  onValueChange,
  options,
  disabled = false,
  name,
  describedBy,
  ariaLabel,
  className = '',
}: {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  disabled?: boolean;
  name?: string;
  describedBy?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const { refs, floatingStyles } = useFloating({
    placement: 'bottom-start',
    strategy: 'fixed',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(3),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, availableWidth, elements }) {
          Object.assign(elements.floating.style, {
            width: `${Math.max(0, Math.min(rects.reference.width, availableWidth))}px`,
            maxHeight: `${Math.max(0, availableHeight)}px`,
          });
        },
      }),
    ],
  });
  const setReference = refs.setReference;
  const attachTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      setReference(node);
      if (node) {
        setContainer(
          node.closest('dialog') ??
            node.closest<HTMLElement>('[data-select-scope]') ??
            document.body,
        );
      }
    },
    [setReference],
  );
  const label = options.find((option) => option.value === value)?.label ?? '';
  return (
    <Listbox value={value} onChange={onValueChange} disabled={disabled} name={name}>
      {({ open }) => (
        <>
          <ListboxButton
            id={id}
            ref={attachTrigger}
            className={`${styles.trigger} ${className}`}
            aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
            aria-describedby={describedBy}
            onKeyDownCapture={(event) => {
              // Headless UI otherwise treats Enter as a form submission on this control.
              if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) event.currentTarget.click();
              }
            }}
          >
            <span>{label}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </ListboxButton>
          {open &&
            container &&
            createPortal(
              <ListboxOptions
                ref={refs.setFloating}
                className={styles.content}
                style={floatingStyles}
                modal={false}
              >
                {options.map((option) => (
                  <ListboxOption
                    className={styles.item}
                    key={option.value}
                    value={option.value}
                    data-option-value={option.value}
                    disabled={option.disabled}
                  >
                    {({ selected }) => (
                      <>
                        <span>{option.label}</span>
                        {selected && <Check size={15} aria-hidden="true" />}
                      </>
                    )}
                  </ListboxOption>
                ))}
              </ListboxOptions>,
              container,
            )}
        </>
      )}
    </Listbox>
  );
}

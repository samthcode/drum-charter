'use client';

// Here and not in the Settings page, as the score player uses these controls as well.
import '../app/settings.css';
import {
  createContext,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Switch } from './ui';
import { useClaimTouch } from './use-claim-touch';

/** Lets a Settings page swap the dock for a mode bar (Reorder), as setlists do. */
export const SettingsModeBarContext = createContext<(bar: ReactNode) => void>(() => {});

/** A page's picture (beside the rows on wide screens) and its rows; without one, rows only. */
export function PageLayout({ picture, children }: { picture?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-page-layout" data-single={picture ? undefined : 'true'}>
      {picture && <div className="settings-showcase">{picture}</div>}
      <div className="settings-page-rows">{children}</div>
    </div>
  );
}

/** A titled run of rows with one optional footer, in place of a hint under every row. */
export function SettingsGroup({
  title,
  footer,
  children,
  id,
}: {
  title?: string;
  footer?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  const titleId = useId();
  return (
    <section
      className="settings-group"
      id={id ? `setting-${id}` : undefined}
      aria-labelledby={title ? titleId : undefined}
    >
      {title && (
        <h2 id={titleId} className="settings-group-title">
          {title}
        </h2>
      )}
      <div className="settings-rows">{children}</div>
      {footer && <p className="settings-group-footer">{footer}</p>}
    </section>
  );
}

/** One setting: label on the left, its control on the right (wrapping below on narrow rows). */
export function SettingRow({
  id,
  label,
  labelId,
  detail,
  children,
  stacked = false,
}: {
  id: string;
  label: ReactNode;
  labelId?: string;
  detail?: ReactNode;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div className="settings-row" id={`setting-${id}`} data-stacked={stacked || undefined}>
      <div className="settings-row-copy">
        <span id={labelId} className="settings-row-label">
          {label}
        </span>
        {detail && <span className="settings-row-detail">{detail}</span>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export function SwitchSetting({
  id,
  label,
  detail,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const labelId = useId();
  return (
    <SettingRow id={id} label={label} labelId={labelId} detail={detail}>
      <Switch checked={checked} disabled={disabled} aria-labelledby={labelId} onChange={onChange} />
    </SettingRow>
  );
}

type ChoiceOption<T> = { value: T; label: string };

/** Segmented choice; selection uses the shared neutral selection plate. */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  labelledBy,
  label,
  wide = false,
}: {
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (next: T) => void;
  labelledBy?: string;
  label?: string;
  wide?: boolean;
}) {
  return (
    <div
      className="settings-segmented"
      data-wide={wide || undefined}
      role="group"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
    >
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ChoiceSetting<T extends string | number>({
  id,
  label,
  detail,
  value,
  options,
  onChange,
  stacked,
}: {
  id: string;
  label: string;
  detail?: ReactNode;
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (next: T) => void;
  stacked?: boolean;
}) {
  const labelId = useId();
  return (
    <SettingRow
      id={id}
      label={label}
      labelId={labelId}
      detail={detail}
      stacked={stacked ?? options.length > 3}
    >
      <Segmented value={value} options={options} onChange={onChange} labelledBy={labelId} />
    </SettingRow>
  );
}

/** Native range on the shared slider skin, with the value shown beside its label. */
export function RangeSetting({
  id,
  label,
  min,
  max,
  step = 1,
  value,
  display,
  valueText,
  onChange,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  display: string;
  valueText?: string;
  onChange: (next: number) => void;
}) {
  const inputId = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="settings-row settings-range" id={`setting-${id}`}>
      <label htmlFor={inputId} className="settings-row-label">
        {label}
      </label>
      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText ?? display}
        style={{ '--range-fill': `${fill}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output htmlFor={inputId} className="settings-range-value">
        {display}
      </output>
    </div>
  );
}

export type PictureOption<T> = {
  value: T;
  label: string;
  caption?: string;
  picture: ReactNode;
};

/** Choices drawn as small pictures of what each one does. */
export function PictureChoice<T extends string>({
  id,
  title,
  value,
  options,
  onChange,
  footer,
}: {
  id: string;
  title: string;
  value: T;
  options: readonly PictureOption<T>[];
  onChange: (next: T) => void;
  footer?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="settings-group" id={`setting-${id}`} aria-labelledby={titleId}>
      <h2 id={titleId} className="settings-group-title">
        {title}
      </h2>
      <div
        className="settings-pictures"
        data-count={options.length}
        role="group"
        aria-labelledby={titleId}
        style={{ '--picture-count': options.length } as CSSProperties}
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="settings-picture"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            <span className="settings-picture-art" aria-hidden="true">
              {option.picture}
            </span>
            <span className="settings-picture-label">{option.label}</span>
            {option.caption && <span className="settings-picture-caption">{option.caption}</span>}
          </button>
        ))}
      </div>
      {footer && <p className="settings-group-footer">{footer}</p>}
    </section>
  );
}

/**
 * Quick tile that is a slider: press and slide sideways (like the sheet's `Aa` chip),
 * or focus it and use the arrow, Page and Home/End keys.
 */
export function ScrubTile({
  label,
  name = label,
  value,
  min,
  max,
  step = 1,
  pxPerStep = 11,
  display,
  valueText,
  onChange,
}: {
  label: string;
  /** A fuller accessible name, containing the visible label. */
  name?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  pxPerStep?: number;
  display: ReactNode;
  valueText: string;
  onChange: (next: number) => void;
}) {
  const [scrubbing, setScrubbing] = useState(false);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    sideways: boolean;
  } | null>(null);
  const tileRef = useRef<HTMLDivElement>(null);
  useClaimTouch(tileRef, () => Boolean(drag.current?.sideways));
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next / step) * step));
  const set = (next: number) => {
    const clamped = clamp(next);
    if (clamped !== value) onChange(clamped);
  };

  // Nothing changes until the press moves mostly sideways, so a scroll that starts on a tile
  // scrolls the page instead.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: value,
      sideways: false,
    };
  };
  const stop = () => {
    drag.current = null;
    setScrubbing(false);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    // A mouse moving with no button down missed its pointerup: the drag is over.
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) return stop();
    const dx = event.clientX - current.x;
    if (!current.sideways) {
      const dy = event.clientY - current.y;
      if (Math.hypot(dx, dy) < 6) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        drag.current = null;
        return;
      }
      current.sideways = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      // Focus follows the drag so keys can fine-tune it, but without a ring: it came from a
      // finger or mouse. The ring returns with the first key press.
      event.currentTarget.dataset.pointerFocus = 'true';
      event.currentTarget.focus({ preventScroll: true });
      setScrubbing(true);
    }
    set(current.start + Math.round(dx / pxPerStep) * step);
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) stop();
  };
  // A touch that starts on a child label/value span receives implicit capture on that span;
  // transferring capture to the tile fires a bubbling `lostpointercapture` from the span.
  const onLostPointerCapture = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) end(event);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    delete event.currentTarget.dataset.pointerFocus;
    const moves: Record<string, number> = {
      ArrowRight: value + step,
      ArrowUp: value + step,
      ArrowLeft: value - step,
      ArrowDown: value - step,
      PageUp: value + step * 4,
      PageDown: value - step * 4,
      Home: min,
      End: max,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    set(moves[event.key]);
  };

  return (
    <div
      ref={tileRef}
      role="slider"
      tabIndex={0}
      className="settings-tile settings-tile-scrub"
      data-scrubbing={scrubbing || undefined}
      aria-label={name}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      title={`${name}: slide sideways to change`}
      style={{ '--tile-progress': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={onLostPointerCapture}
      onBlur={(event) => delete event.currentTarget.dataset.pointerFocus}
      onKeyDown={onKeyDown}
    >
      <span className="settings-tile-label">{label}</span>
      <span className="settings-tile-value">{display}</span>
      <span className="settings-tile-track" aria-hidden="true" />
    </div>
  );
}

/** Quick tile that is an on/off switch. */
export function SwitchTile({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="settings-tile settings-tile-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="settings-tile-label">{label}</span>
      <span className="settings-tile-state">
        <span className="settings-tile-value">{checked ? 'On' : 'Off'}</span>
        <span className="settings-tile-dot" aria-hidden="true" />
      </span>
    </button>
  );
}

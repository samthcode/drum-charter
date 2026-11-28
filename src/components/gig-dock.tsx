'use client';

import { ArrowLeftRight, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { SongView } from '@/lib/setlists';

export function GigDock({
  view,
  available,
  previous,
  next,
  nextTitle,
  onView,
  onPrevious,
  onNext,
}: {
  view: SongView;
  available: Record<SongView, boolean>;
  previous: boolean;
  next: boolean;
  nextTitle?: string;
  onView: (view: SongView) => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState({ source: view, value: view });
  if (selection.source !== view) setSelection({ source: view, value: view });
  const selectedView = selection.value;
  const keyboard = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gate = useRef<HTMLButtonElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const optionsId = useId();
  const canSwitch = available.chart && available.lyrics;
  function cancelTimer() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }
  function close() {
    cancelTimer();
    setOpen(false);
    if (keyboard.current) gate.current?.focus({ preventScroll: true });
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('.gig-dock')) return;
      cancelTimer();
      setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  function choose(nextView: SongView) {
    if (!available[nextView]) return;
    cancelTimer();
    setSelection({ source: view, value: nextView });
    onView(nextView);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) close();
    else timer.current = setTimeout(close, nextView === view ? 70 : 150);
  }
  return (
    <div
      className="gig-dock"
      data-open={open}
      onPointerDownCapture={() => {
        keyboard.current = false;
      }}
      onKeyDownCapture={() => {
        keyboard.current = true;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        className="gig-back"
        aria-label={open ? 'Return to song navigation' : 'Previous song'}
        disabled={!open && !previous}
        onClick={open ? close : onPrevious}
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <div className="gig-window">
        <div className="gig-navigation" inert={open} aria-hidden={open}>
          <button
            type="button"
            className="gig-next"
            disabled={!next}
            aria-label={next ? `Next song: ${nextTitle}` : 'End of set'}
            onClick={onNext}
          >
            <span>
              <small>{next ? 'Up next' : 'End of set'}</small>
              <strong>{next ? nextTitle : 'Last song'}</strong>
            </span>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
          <button
            ref={gate}
            type="button"
            className="gig-view"
            aria-label={
              canSwitch
                ? 'Change view'
                : `${available.chart ? 'Lyrics' : 'Chart'} unavailable for this song`
            }
            aria-controls={optionsId}
            aria-expanded={open}
            disabled={!canSwitch}
            onClick={() => {
              cancelTimer();
              setOpen(true);
              if (keyboard.current)
                requestAnimationFrame(() =>
                  choices.current
                    ?.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)
                    ?.focus({ preventScroll: true }),
                );
            }}
          >
            <small>View</small>
            <strong>
              {selectedView === 'chart' ? 'Chart' : 'Lyrics'}
              <ArrowLeftRight size={14} aria-hidden="true" />
            </strong>
          </button>
        </div>
        <div
          ref={choices}
          id={optionsId}
          className="gig-views"
          role="group"
          aria-label="Song view"
          data-view={selectedView}
          inert={!open}
          aria-hidden={!open}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const buttons = [
              ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
            ];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[
              (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
            ]?.focus();
          }}
        >
          <span className="gig-selection" aria-hidden="true" />
          {(['chart', 'lyrics'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              data-view={choice}
              disabled={!available[choice]}
              aria-pressed={selectedView === choice}
              onClick={() => choose(choice)}
            >
              {choice === 'chart' ? 'Chart' : 'Lyrics'}
              <Check size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

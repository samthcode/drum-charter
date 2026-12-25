'use client';

import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ChevronLeft, Search, Zap } from 'lucide-react';
import { usePreferences } from './preferences';
import { useDiscardGuard } from './discard-guard';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { useOpenChart } from './use-open-chart';
import { focusInPlace } from './use-visual-viewport';

export { FIND_SONG, NEW_CHART, requestNewChart } from '@/lib/new-chart-events';

export function NewChartDialog({
  onClose,
  onSearch,
}: {
  onClose: () => void;
  onSearch: () => void;
}) {
  const { blank } = useOpenChart();
  const { prefs } = usePreferences();
  const directScratch = prefs.newChartFlow !== 'search';
  const [scratch, setScratch] = useState(directScratch);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const primary = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const ready = Boolean(title.trim());
  const sheetRef = useRef<PillSheetHandle>(null);
  const discard = useDiscardGuard({
    dirty: ready || Boolean(artist.trim()),
    sheet: sheetRef,
    what: 'This chart has not been created yet.',
  });
  const search = () => discard.guard(onSearch);
  const primaryView: 'chart' | 'quick' | 'lyrics' =
    prefs.newChartFlow === 'quick' ? 'quick' : prefs.newChartFlow === 'lyrics' ? 'lyrics' : 'chart';
  const primaryLabel =
    primaryView === 'lyrics'
      ? 'Lyrics only'
      : primaryView === 'quick'
        ? 'Quick input'
        : 'Create chart';

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="New chart"
        className="new-chart-sheet"
        subtitle={
          scratch
            ? 'Start with a blank chart, lyrics sheet, or quick script.'
            : 'Search for a recording or start from scratch.'
        }
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        initialFocus="[data-new-chart-primary]"
        morphKey={scratch ? 'scratch' : 'choose'}
        actions={
          scratch ? (
            <>
              {directScratch ? (
                <PillIconCell label="Search for a song" divided onClick={search}>
                  <Search size={17} aria-hidden="true" />
                </PillIconCell>
              ) : (
                <PillIconCell
                  label="Back"
                  divided
                  onClick={() => {
                    flushSync(() => setScratch(false));
                    primary.current?.focus({ preventScroll: true });
                  }}
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </PillIconCell>
              )}
              {primaryView !== 'lyrics' && (
                <button
                  type="button"
                  className="pill-cell pill-vdiv"
                  disabled={!ready}
                  onClick={() => {
                    onClose();
                    blank(title, false, 'lyrics', artist);
                  }}
                >
                  <small aria-hidden="true">Mode</small>
                  <strong>Lyrics only</strong>
                </button>
              )}
              {primaryView !== 'quick' && (
                <PillIconCell
                  label="Quick input"
                  divided
                  tight
                  disabled={!ready}
                  onClick={() => {
                    onClose();
                    blank(title, false, 'quick', artist);
                  }}
                >
                  <Zap size={16} aria-hidden="true" />
                </PillIconCell>
              )}
              {primaryView !== 'chart' && (
                <button
                  type="button"
                  className="pill-cell pill-vdiv"
                  disabled={!ready}
                  onClick={() => {
                    onClose();
                    blank(title, false, 'chart', artist);
                  }}
                >
                  <small aria-hidden="true">Mode</small>
                  <strong>Create chart</strong>
                </button>
              )}
              <PillHeroButton type="submit" form={formId} disabled={!ready}>
                {primaryLabel}
              </PillHeroButton>
            </>
          ) : (
            <>
              <button
                type="button"
                className="pill-cell pill-flex pill-vdiv"
                onClick={() => {
                  flushSync(() => setScratch(true));
                  focusInPlace(titleInput.current);
                }}
              >
                <small aria-hidden="true">Blank</small>
                <strong>Start from scratch</strong>
              </button>
              <PillHeroButton ref={primary} data-new-chart-primary onClick={search}>
                <Search size={15} aria-hidden="true" />
                Search for a song
              </PillHeroButton>
            </>
          )
        }
      >
        {scratch ? (
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              if (!title.trim()) return;
              onClose();
              blank(title, false, primaryView, artist);
            }}
          >
            <Field label="Song name">
              <input
                data-new-chart-primary
                ref={titleInput}
                value={title}
                maxLength={300}
                required
                placeholder="Song title"
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>
            <Field label="Artist (optional)">
              <input
                value={artist}
                maxLength={300}
                placeholder="Artist name"
                onChange={(event) => setArtist(event.target.value)}
              />
            </Field>
          </form>
        ) : (
          <p className="muted small">
            Searching pulls song details, lyrics, and audio previews when available.
          </p>
        )}
      </PillSheet>
      {discard.prompt}
    </>
  );
}

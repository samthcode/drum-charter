'use client';

import { useId, useState } from 'react';
import { ChevronLeft, Search, Zap } from 'lucide-react';
import { usePreferences } from './preferences';
import { Field, PillSheet } from './ui';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { useOpenChart } from './use-open-chart';

export const NEW_CHART = 'drumcharter:new-chart';
export const FIND_SONG = 'drumcharter:find-song';
export function requestNewChart() {
  window.dispatchEvent(new Event(NEW_CHART));
}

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
  const formId = useId();
  const ready = Boolean(title.trim());
  const primaryView: 'chart' | 'quick' | 'lyrics' =
    prefs.newChartFlow === 'quick' ? 'quick' : prefs.newChartFlow === 'lyrics' ? 'lyrics' : 'chart';
  const primaryLabel =
    primaryView === 'lyrics'
      ? 'Lyrics only'
      : primaryView === 'quick'
        ? 'Quick input'
        : 'Create chart';

  return (
    <PillSheet
      title="New chart"
      subtitle={
        scratch
          ? 'Start with a blank chart, lyrics sheet, or quick script.'
          : 'Search for a recording or start from scratch.'
      }
      onClose={onClose}
      initialFocus={scratch ? 'input' : '[data-new-chart-primary]'}
      actions={
        scratch ? (
          <>
            {directScratch ? (
              <PillIconCell label="Search for a song" divided onClick={onSearch}>
                <Search size={17} aria-hidden="true" />
              </PillIconCell>
            ) : (
              <PillIconCell label="Back" divided onClick={() => setScratch(false)}>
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
              onClick={() => setScratch(true)}
            >
              <small aria-hidden="true">Blank</small>
              <strong>Start from scratch</strong>
            </button>
            <PillHeroButton data-new-chart-primary onClick={onSearch}>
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
              autoFocus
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
  );
}

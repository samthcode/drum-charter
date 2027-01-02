'use client';

import { useId, useRef, useState } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { FilePlus2, FileText, Search, Zap } from 'lucide-react';
import type { Rgb } from '@/lib/cover-colours';
import { quickInputHref } from '@/lib/new-chart-events';
import { usePreferences } from './preferences';
import { useDiscardGuard } from './discard-guard';
import { CoverWash } from './cover-wash';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { useOpenChart } from './use-open-chart';

export { FIND_SONG, NEW_CHART, requestFindSong, requestNewChart } from '@/lib/new-chart-events';

const NEW_CHART_WASH: readonly [Rgb, Rgb, Rgb] = [
  [120, 165, 148],
  [150, 100, 220],
  [96, 132, 118],
];

export function NewChartDialog({
  onClose,
  onSearch,
}: {
  onClose: () => void;
  onSearch: () => void;
}) {
  const router = useRouter();
  const { blank } = useOpenChart();
  const { prefs } = usePreferences();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const titleInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const hasText = Boolean(title.trim() || artist.trim());
  const discard = useDiscardGuard({
    dirty: hasText,
    sheet: sheetRef,
    what: 'This chart has not been created yet.',
  });
  const search = () => discard.guard(onSearch);

  const searchFirst = prefs.newChartFlow === 'search' && !hasText;
  const primaryView: 'chart' | 'quick' | 'lyrics' =
    prefs.newChartFlow === 'quick' ? 'quick' : prefs.newChartFlow === 'lyrics' ? 'lyrics' : 'chart';
  const primaryLabel =
    primaryView === 'lyrics'
      ? 'Lyrics only'
      : primaryView === 'quick'
        ? 'Quick input'
        : 'Create chart';

  const openQuick = () => {
    onClose();
    router.push(quickInputHref(title, artist));
  };

  const openBlank = () => {
    onClose();
    blank(title, false, 'chart', artist);
  };

  const openLyrics = () => {
    onClose();
    blank(title, false, 'lyrics', artist);
  };

  const runPrimary = () => {
    if (searchFirst) {
      onSearch();
      return;
    }
    if (primaryView === 'quick') openQuick();
    else if (primaryView === 'lyrics') openLyrics();
    else openBlank();
  };

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="New chart"
        className="new-chart-sheet"
        subtitle="Name it now, or jump straight in untitled."
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        initialFocus="[data-new-chart-primary]"
        wash={
          <CoverWash
            songs={[]}
            fallback={NEW_CHART_WASH}
            fixedPools
            className="search-sheet-wash"
          />
        }
        actions={
          <PillActionGroup transitionKey={searchFirst ? 'search' : primaryView}>
            {searchFirst ? (
              <>
                <PillHeroButton kind="secondary" icon={<FilePlus2 size={14} />} onClick={openBlank}>
                  Create chart
                </PillHeroButton>
                <PillHeroButton type="submit" form={formId} icon={<Search size={14} />}>
                  Search for a song
                </PillHeroButton>
              </>
            ) : (
              <>
                <PillHeroButton kind="secondary" icon={<Search size={14} />} onClick={search}>
                  Search for a song
                </PillHeroButton>
                <PillHeroButton
                  type="submit"
                  form={formId}
                  icon={
                    primaryView === 'quick' ? (
                      <Zap size={14} />
                    ) : primaryView === 'lyrics' ? (
                      <FileText size={14} />
                    ) : (
                      <FilePlus2 size={14} />
                    )
                  }
                >
                  {primaryLabel}
                </PillHeroButton>
              </>
            )}
          </PillActionGroup>
        }
      >
        <form
          id={formId}
          className="new-chart-form"
          onSubmit={(event) => {
            event.preventDefault();
            runPrimary();
          }}
        >
          <Field label="Song name">
            <input
              data-new-chart-primary
              ref={titleInput}
              value={title}
              maxLength={300}
              placeholder="Untitled song"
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

        <div className="new-chart-modes" role="group" aria-label="Creation mode">
          <button type="button" className="search-tile search-tile-quick" onClick={openQuick}>
            <Zap size={16} className="search-tile-icon" aria-hidden="true" />
            <span className="search-tile-copy">
              <strong>Quick input</strong>
              <small>Type sections, bars &amp; BPM — straight to chart</small>
            </span>
          </button>
          <div className="search-create-pair">
            <button type="button" className="search-tile search-tile-blank" onClick={openBlank}>
              <FilePlus2 size={16} className="search-tile-icon" aria-hidden="true" />
              <span className="search-tile-copy">
                <strong>Blank chart</strong>
                <small>Empty canvas</small>
              </span>
            </button>
            <button type="button" className="search-tile search-tile-lyrics" onClick={openLyrics}>
              <FileText size={16} className="search-tile-icon" aria-hidden="true" />
              <span className="search-tile-copy">
                <strong>Lyrics only</strong>
                <small>Words sheet</small>
              </span>
            </button>
          </div>
        </div>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

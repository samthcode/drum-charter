'use client';

import { useSyncExternalStore, type CSSProperties } from 'react';
import { ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react';
import { newSection, type Section } from '@/lib/model-core';
import { chartRowPaddingPx } from '@/lib/sheet';
import { STAGE_PROFILES, type Preferences, type StageProfileId } from '@/lib/preferences-core';
import { ChartTimeline } from './chart-timeline';

export type PreviewMode = 'chart' | 'lyrics';

const WIDE_READER = '(min-width: 1100px)';
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(WIDE_READER);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
const wideReader = () => window.matchMedia(WIDE_READER).matches;
const narrowReader = () => false;

export function createPreviewSections(): Section[] {
  const verse: Section = {
    ...newSection('Verse 1', 'verse', [
      { id: 'pv-v1-1', text: 'Midnight traffic fades along the avenue', stanza: 0, time: null },
      { id: 'pv-v1-2', text: 'Low lights humming in the rear-view', stanza: 0, time: null },
    ]),
    id: 'pv-verse',
    bars: 8,
    notes: 'Rim click on 4, dry kick pocket',
  };

  const chorus: Section = {
    ...newSection('Chorus 1', 'chorus', [
      { id: 'pv-c1-1', text: 'Hold the streetlights through the rain', stanza: 1, time: null },
      { id: 'pv-c1-2', text: 'Keep the backbeat driving straight', stanza: 1, time: null },
    ]),
    id: 'pv-chorus',
    bars: 16,
    notes: 'Open hats, crash on 1 & 9',
    cueIds: ['pv-c1-1'],
  };

  const cue: Section = {
    ...newSection('Cue', 'unknown', []),
    id: 'pv-cue',
    cue: true,
    expression: 'Full band stop on beat 3 · 2-bar tom build',
  };

  const bridge: Section = {
    ...newSection('Bridge', 'bridge', [
      { id: 'pv-b1-1', text: 'Everything slows before the drop', stanza: 2, time: null },
    ]),
    id: 'pv-bridge',
    bars: 8,
    notes: 'Half-time feel, ride bell pulse',
  };

  return [verse, chorus, cue, bridge];
}

export function PreferencesPreview({
  prefs,
  activeProfile,
  sections,
  mode,
  onModeChange,
  onToggleCue,
  open = true,
  onToggleOpen,
  split = false,
}: {
  prefs: Preferences;
  activeProfile: StageProfileId | 'custom';
  sections: Section[];
  mode: PreviewMode;
  onModeChange: (mode: PreviewMode) => void;
  onToggleCue: (sectionId: string, lineId: string) => void;
  open?: boolean;
  onToggleOpen?: () => void;
  split?: boolean;
}) {
  const wide = useSyncExternalStore(subscribeWidth, wideReader, narrowReader);

  const scale = prefs.defaultChartScale / 18;
  const scalePct = Math.round(scale * 100);
  const meterLabel = prefs.defaultMeter || 'No meter';
  const profileName =
    activeProfile === 'custom'
      ? 'Custom'
      : (STAGE_PROFILES.find((item) => item.id === activeProfile)?.name ?? 'Custom');

  // In side-by-side split pane, keep the preview single-column so rows stay roomy beside the cards.
  const paired = !split && wide && prefs.wideLayout === 'both' && mode === 'chart';
  const showPulse = prefs.stagePulse === 'all' && !prefs.oledBlack;

  const stageStyle = {
    '--reading-scale': scale,
    '--lyric-size': `${prefs.defaultLyricSize}px`,
    '--row-pad': `${chartRowPaddingPx(prefs.defaultChartScale, prefs.chartDensity)}px`,
  } as CSSProperties;

  return (
    <section
      className="prefs-preview-shell"
      aria-label="Live interactive sheet preview"
      data-oled={prefs.oledBlack ? 'true' : 'false'}
      data-stage-pulse={showPulse ? 'on' : 'off'}
      data-split={split ? 'true' : undefined}
    >
      <div className="prefs-preview-bar">
        <div className="prefs-preview-identity">
          <span className="prefs-preview-dot" aria-hidden="true" />
          <span className="prefs-preview-kicker">Live sheet preview</span>
          <span className="prefs-preview-readout">
            {scalePct}% chart · {prefs.defaultLyricSize}px lyrics · {meterLabel}
          </span>
        </div>

        <div className="prefs-preview-meta">
          <div className="prefs-preview-modes" role="group" aria-label="Preview mode">
            <button
              type="button"
              className="prefs-preview-mode-btn"
              aria-pressed={mode === 'chart'}
              data-active={mode === 'chart' ? 'true' : undefined}
              onClick={() => onModeChange('chart')}
            >
              Chart
            </button>
            <button
              type="button"
              className="prefs-preview-mode-btn"
              aria-pressed={mode === 'lyrics'}
              data-active={mode === 'lyrics' ? 'true' : undefined}
              onClick={() => onModeChange('lyrics')}
            >
              Lyrics
            </button>
          </div>
          <span className="prefs-preview-status">
            <Sparkles size={11} aria-hidden="true" />
            {profileName}
            {prefs.oledBlack ? ' · OLED' : ''}
          </span>
          {onToggleOpen && !split && (
            <button
              type="button"
              className="prefs-preview-toggle"
              aria-expanded={open}
              onClick={onToggleOpen}
            >
              {open ? (
                <>
                  Hide
                  <ChevronUp size={14} aria-hidden="true" />
                </>
              ) : (
                <>
                  Show
                  <ChevronDown size={14} aria-hidden="true" />
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {(open || split) && (
        <div
          className="prefs-preview-stage"
          data-reading-roomy={prefs.defaultChartScale > 24}
          data-density={prefs.chartDensity}
          data-paired={paired}
          style={stageStyle}
        >
          <div className="prefs-preview-songhead">
            <div className="prefs-preview-songtitle">
              <span className="prefs-preview-monogram" aria-hidden="true">
                MD
              </span>
              <div className="prefs-preview-songcopy">
                <strong>Midnight Drive</strong>
                <span>The Night Shifts</span>
              </div>
            </div>
            <div className="prefs-preview-songtags">
              <span>120 BPM</span>
              {prefs.defaultMeter && <span>{prefs.defaultMeter}</span>}
              {mode === 'chart' && wide && !split && (
                <span className="prefs-preview-wide-tag">
                  {prefs.wideLayout === 'both' ? 'Paired wide' : 'Single view'}
                </span>
              )}
            </div>
          </div>

          {mode === 'lyrics' ? (
            <div className="lyric-sheet prefs-preview-lyrics-view" aria-label="Sample song lyrics">
              {sections
                .filter((section) => section.lines.length > 0)
                .map((section) => (
                  <p key={section.id}>
                    {section.lines.map((line) => (
                      <span key={line.id}>
                        {line.text}
                        <br />
                      </span>
                    ))}
                  </p>
                ))}
            </div>
          ) : (
            <ChartTimeline
              sections={sections}
              compact={false}
              showHead
              paired={paired}
              onCue={onToggleCue}
            />
          )}

          <div className="prefs-preview-pulse" aria-hidden="true" />
        </div>
      )}
    </section>
  );
}

/**
 * Compact 2-row sticky live preview slice (Chorus + Cue, or 2-line Lyrics) that docks
 * automatically under the topbar while scrolling through visual sheet controls and glides
 * away once scrolling into non-visual sections.
 */
export function CompactPreviewDock({
  prefs,
  sections,
  mode,
  visible,
  onModeChange,
  onDismiss,
}: {
  prefs: Preferences;
  sections: Section[];
  mode: PreviewMode;
  visible: boolean;
  onModeChange: (mode: PreviewMode) => void;
  onDismiss: () => void;
}) {
  const scale = prefs.defaultChartScale / 18;
  const scalePct = Math.round(scale * 100);
  const showPulse = prefs.stagePulse === 'all' && !prefs.oledBlack;
  // Pick the 2 highest-signal rows (Chorus + Cue) so numbering, scale, palette,
  // highlights, pinned lyric cues, and cue diamond are all visible in minimal height.
  const chorus = sections.find((s) => s.id === 'pv-chorus') ?? sections[0];
  const cue = sections.find((s) => s.id === 'pv-cue') ?? sections[1];
  const sliceSections = [chorus, cue].filter(Boolean);

  const stageStyle = {
    '--reading-scale': scale,
    '--lyric-size': `${prefs.defaultLyricSize}px`,
    '--row-pad': `${chartRowPaddingPx(prefs.defaultChartScale, prefs.chartDensity)}px`,
  } as CSSProperties;

  return (
    <aside
      className="prefs-compact-dock"
      aria-label="Compact live sheet preview"
      data-visible={visible ? 'true' : 'false'}
      data-oled={prefs.oledBlack ? 'true' : 'false'}
      data-stage-pulse={showPulse ? 'on' : 'off'}
      inert={!visible}
      aria-hidden={!visible}
    >
      <div className="prefs-compact-bar">
        <div className="prefs-compact-title">
          <span className="prefs-preview-dot" aria-hidden="true" />
          <span className="prefs-compact-readout">
            {mode === 'lyrics' ? `${prefs.defaultLyricSize}px lyrics` : `${scalePct}% chart`}
            {prefs.defaultMeter ? ` · ${prefs.defaultMeter}` : ''}
            {prefs.oledBlack ? ' · OLED' : ''}
          </span>
        </div>

        <div className="prefs-compact-actions">
          <div className="prefs-preview-modes" role="group" aria-label="Compact preview mode">
            <button
              type="button"
              className="prefs-preview-mode-btn"
              aria-pressed={mode === 'chart'}
              data-active={mode === 'chart' ? 'true' : undefined}
              onClick={() => onModeChange('chart')}
            >
              Chart
            </button>
            <button
              type="button"
              className="prefs-preview-mode-btn"
              aria-pressed={mode === 'lyrics'}
              data-active={mode === 'lyrics' ? 'true' : undefined}
              onClick={() => onModeChange('lyrics')}
            >
              Lyrics
            </button>
          </div>
          <button
            type="button"
            className="prefs-compact-close"
            aria-label="Dismiss floating live preview"
            title="Hide floating preview"
            onClick={onDismiss}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="prefs-compact-stage"
        data-reading-roomy={prefs.defaultChartScale > 24}
        data-density={prefs.chartDensity}
        style={stageStyle}
      >
        {mode === 'lyrics' ? (
          <div className="lyric-sheet prefs-compact-lyrics">
            <p>
              {chorus?.lines.map((line) => (
                <span key={line.id}>
                  {line.text}
                  <br />
                </span>
              ))}
            </p>
          </div>
        ) : (
          <ChartTimeline sections={sliceSections} compact={false} showHead={false} />
        )}
        <div className="prefs-preview-pulse" aria-hidden="true" />
      </div>
    </aside>
  );
}

'use client';

import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical } from 'lucide-react';
import {
  LISTEN_EXTRA_NAMES,
  LISTEN_PROVIDER_NAMES,
  LISTEN_PROVIDERS,
  listenOrder,
  moveListenProvider,
  withListenDefault,
  type ListenExtra,
  type ListenProvider,
} from '@/lib/listen';
import { LISTEN_EXTRA_ICONS, ListenCover, ProviderMark } from './listen-on';
import { PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { recentSongs } from '@/lib/chart-names';
import type { Song } from '@/lib/model-core';
import { DEFAULT_SKIP_SECONDS, SKIP_INTERVALS, type Preferences } from '@/lib/preferences-core';
import { PageLayout, SettingRow, SettingsGroup, SettingsModeBarContext } from './settings-controls';
import { Switch } from './ui';
import { useDragReorder } from './use-drag-reorder';
import { useWorkspace } from './workspace';

const EXTRA_PREFS = {
  'drum-covers': 'listenDrumCovers',
  'drum-cams': 'listenDrumCams',
} as const satisfies Record<ListenExtra, keyof Preferences>;

/** The latest song's own cover, working as it does on its sheet, to try the choices below on. */
function CoverTester({ song }: { song: Song }) {
  const { prefs } = usePreferences();
  return (
    <div className="settings-tester">
      <div className="settings-listen-try">
        <ListenCover song={song} />
        <div>
          <strong>{song.title}</strong>
          <span>Tap for {LISTEN_PROVIDER_NAMES[prefs.listenProvider]} · hold for more</span>
        </div>
      </div>
    </div>
  );
}

export function ListeningPage() {
  const { library } = useWorkspace();
  const [latest] = recentSongs(library.songs, library.charts, 1);
  return (
    <PageLayout picture={latest && <CoverTester song={latest.song} />}>
      <ListenSettings />
    </PageLayout>
  );
}

/**
 * Which service a tap on the cover opens, which services the hold sheet lists and in what
 * order (numbered handles that drag, or Reorder's arrows, as in a setlist; the default always
 * stays first), and the drum video searches beside them.
 */
function ListenSettings() {
  const { prefs, updatePrefs, setPref } = usePreferences();
  const selectId = useId();
  const skipId = useId();
  const setModeBar = useContext(SettingsModeBarContext);
  const labelPrefix = useId();
  const [organising, setOrganising] = useState(false);
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  /** The row Done returns focus to: the handle tapped to start, then the last one moved. */
  const [anchor, setAnchor] = useState<string | null>(null);
  const order = listenOrder(prefs);
  // With one service below the default there is nothing to reorder.
  const canReorder = order.length > 2;
  const reordering = organising && canReorder;
  const off = LISTEN_PROVIDERS.filter((provider) => !order.includes(provider));
  const reorder = useDragReorder({
    listRef,
    attr: 'listen',
    order,
    fixed: 1,
    onMove: (from, to) => {
      setAnchor(from);
      updatePrefs((current) => ({
        listenProviders: moveListenProvider(current, from as ListenProvider, to as ListenProvider),
      }));
      setNotice(`${LISTEN_PROVIDER_NAMES[from as ListenProvider]} moved.`);
    },
  });

  useEffect(() => {
    if (!reordering) return;
    setModeBar(
      <>
        <span className="pill-mode-hint">Drag handles or use arrows to reorder</span>
        <PillHeroButton
          onClick={() => {
            setOrganising(false);
            // Done leaves with the mode bar; keep the place in the list instead.
            const list = listRef.current;
            const handle = 'button.running-grip';
            const row = list?.querySelector(`[data-listen="${anchor}"]`);
            (
              row?.querySelector<HTMLElement>(handle) ?? list?.querySelector<HTMLElement>(handle)
            )?.focus();
          }}
        >
          <Check size={15} aria-hidden="true" />
          Done
        </PillHeroButton>
      </>,
    );
    return () => setModeBar(null);
  }, [reordering, anchor, setModeBar]);

  function startReorder(provider: ListenProvider) {
    setAnchor(provider);
    setOrganising(true);
  }

  function setShown(provider: ListenProvider, shown: boolean) {
    updatePrefs((current) => {
      const rest = listenOrder(current).filter((item) => item !== provider);
      return { listenProviders: shown ? [...rest, provider] : rest };
    });
  }

  return (
    <>
      <SettingsGroup
        title="Cover art"
        footer="Tap a song's cover to play it there. Hold the cover for the services below."
      >
        <SettingRow id="listen" label={<label htmlFor={selectId}>Tap to listen on</label>}>
          <select
            id={selectId}
            className="settings-select"
            value={prefs.listenProvider}
            onChange={(event) =>
              updatePrefs((current) =>
                withListenDefault(current, event.target.value as ListenProvider),
              )
            }
          >
            {LISTEN_PROVIDERS.map((provider) => (
              <option key={provider} value={provider}>
                {LISTEN_PROVIDER_NAMES[provider]}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup
        id="listen-services"
        title="Hold for"
        footer={canReorder ? 'Drag a number to reorder. Your default stays first.' : undefined}
      >
        <ol
          ref={listRef}
          className="listen-order"
          aria-label={reordering ? 'Reordering services' : 'Services'}
        >
          {order.map((provider, index) => {
            const name = LISTEN_PROVIDER_NAMES[provider];
            const isDefault = index === 0;
            const number = String(index + 1).padStart(2, '0');
            const position = (
              <span className="running-position" aria-hidden="true">
                {number}
              </span>
            );
            return (
              <li
                key={provider}
                className="listen-order-row"
                data-listen={provider}
                data-dragging={reorder.draggingId === provider || undefined}
              >
                {isDefault || !canReorder ? (
                  <span className="running-grip listen-order-fixed">{position}</span>
                ) : (
                  <button
                    type="button"
                    className="running-grip"
                    aria-label={`Reorder ${name}, ${number}`}
                    {...reorder.handleProps(provider, () => startReorder(provider))}
                  >
                    <span aria-hidden="true">{position}</span>
                    <GripVertical size={12} aria-hidden="true" />
                  </button>
                )}
                <ProviderMark provider={provider} />
                <span className="settings-row-copy">
                  <span className="settings-row-label" id={`${labelPrefix}-${provider}`}>
                    {name}
                  </span>
                  {isDefault && <span className="settings-row-detail">Default, always shown</span>}
                </span>
                {isDefault ? null : reordering ? (
                  <span className="running-moves">
                    <button
                      type="button"
                      aria-label={`Move ${name} up`}
                      disabled={index <= 1}
                      onClick={() => reorder.move(provider, order[index - 1])}
                    >
                      <ArrowUp size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${name} down`}
                      disabled={index === order.length - 1}
                      onClick={() => reorder.move(provider, order[index + 1])}
                    >
                      <ArrowDown size={16} aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <Switch
                    checked
                    aria-labelledby={`${labelPrefix}-${provider}`}
                    onChange={() => setShown(provider, false)}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </SettingsGroup>
      <p className="sr-only" role="status">
        {notice}
      </p>

      {off.length > 0 && (
        <SettingsGroup title="More services">
          {off.map((provider) => (
            <ListenRow
              key={provider}
              id={`listen-${provider}`}
              icon={<ProviderMark provider={provider} />}
              label={LISTEN_PROVIDER_NAMES[provider]}
              checked={false}
              onChange={() => setShown(provider, true)}
            />
          ))}
        </SettingsGroup>
      )}

      <SettingsGroup title="Reference audio & video">
        <SettingRow id="reference-skip" label={<label htmlFor={skipId}>Skip interval</label>}>
          <select
            id={skipId}
            className="settings-select"
            value={prefs.referenceSkipSeconds ?? DEFAULT_SKIP_SECONDS}
            onChange={(event) =>
              setPref('referenceSkipSeconds', SKIP_INTERVALS[event.currentTarget.selectedIndex])
            }
          >
            {SKIP_INTERVALS.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds} {seconds === 1 ? 'second' : 'seconds'}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup id="drum-videos" title="Drum videos">
        {(Object.keys(EXTRA_PREFS) as ListenExtra[]).map((extra) => {
          const key = EXTRA_PREFS[extra];
          const Icon = LISTEN_EXTRA_ICONS[extra];
          return (
            <ListenRow
              key={extra}
              id={extra}
              icon={
                <span className="listen-extra-mark" aria-hidden="true">
                  <Icon size={15} />
                </span>
              }
              label={LISTEN_EXTRA_NAMES[extra]}
              checked={prefs[key]}
              onChange={(value) => setPref(key, value)}
            />
          );
        })}
      </SettingsGroup>
    </>
  );
}

function ListenRow({
  id,
  icon,
  label,
  checked,
  onChange,
}: {
  id: string;
  icon: ReactNode;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const labelId = useId();
  return (
    <SettingRow
      id={id}
      labelId={labelId}
      label={
        <span className="listen-row-label">
          {icon}
          {label}
        </span>
      }
    >
      <Switch checked={checked} aria-labelledby={labelId} onChange={onChange} />
    </SettingRow>
  );
}

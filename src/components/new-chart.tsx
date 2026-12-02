'use client';

import { useState } from 'react';
import { usePreferences } from './preferences';
import { Button, Field, Modal } from './ui';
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
  const primaryView: 'chart' | 'quick' | 'lyrics' =
    prefs.newChartFlow === 'quick' ? 'quick' : prefs.newChartFlow === 'lyrics' ? 'lyrics' : 'chart';
  return (
    <Modal title="New chart" onClose={onClose} initialFocus="[data-new-chart-primary]">
      {scratch ? (
        <form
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
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="Artist (optional)">
            <input
              value={artist}
              maxLength={300}
              onChange={(event) => setArtist(event.target.value)}
            />
          </Field>
          <div className="button-row end">
            {directScratch ? (
              <Button onClick={onSearch}>Search for a song</Button>
            ) : (
              <Button onClick={() => setScratch(false)}>Back</Button>
            )}
            <Button
              type={primaryView === 'lyrics' ? 'submit' : 'button'}
              kind={primaryView === 'lyrics' ? 'primary' : 'secondary'}
              disabled={!title.trim()}
              onClick={
                primaryView === 'lyrics'
                  ? undefined
                  : () => {
                      onClose();
                      blank(title, false, 'lyrics', artist);
                    }
              }
            >
              Lyrics only
            </Button>
            <Button
              type={primaryView === 'quick' ? 'submit' : 'button'}
              kind={primaryView === 'quick' ? 'primary' : 'secondary'}
              disabled={!title.trim()}
              onClick={
                primaryView === 'quick'
                  ? undefined
                  : () => {
                      onClose();
                      blank(title, false, 'quick', artist);
                    }
              }
            >
              Quick input
            </Button>
            <Button
              type={primaryView === 'chart' ? 'submit' : 'button'}
              kind={primaryView === 'chart' ? 'primary' : 'secondary'}
              disabled={!title.trim()}
              onClick={
                primaryView === 'chart'
                  ? undefined
                  : () => {
                      onClose();
                      blank(title, false, 'chart', artist);
                    }
              }
            >
              Create chart
            </Button>
          </div>
        </form>
      ) : (
        <div className="button-row">
          <Button data-new-chart-primary kind="primary" onClick={onSearch}>
            Search for a song
          </Button>
          <Button onClick={() => setScratch(true)}>Start from scratch</Button>
        </div>
      )}
    </Modal>
  );
}

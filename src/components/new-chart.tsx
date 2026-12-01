'use client';

import { useState } from 'react';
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
  const [scratch, setScratch] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  return (
    <Modal title="New chart" onClose={onClose} initialFocus="[data-new-chart-primary]">
      {scratch ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim()) return;
            onClose();
            blank(title, false, 'chart', artist);
          }}
        >
          <Field label="Song name">
            <input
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
            <Button onClick={() => setScratch(false)}>Back</Button>
            <Button
              disabled={!title.trim()}
              onClick={() => {
                onClose();
                blank(title, false, 'lyrics', artist);
              }}
            >
              Lyrics only
            </Button>
            <Button
              disabled={!title.trim()}
              onClick={() => {
                onClose();
                blank(title, false, 'quick', artist);
              }}
            >
              Quick input
            </Button>
            <Button type="submit" kind="primary" disabled={!title.trim()}>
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

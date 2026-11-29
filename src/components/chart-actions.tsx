'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { Download, Layers, MoreHorizontal, Play, Trash2 } from 'lucide-react';
import { chartsForSong, songHubHref } from '@/lib/chart-names';
import { validMeter, type Chart } from '@/lib/model';
import { Button, Field, Modal } from './ui';
import { usePopup } from './use-popup';
import { useWorkspace } from './workspace';
import { LyricSizeSlider } from './lyric-size';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

type ActionGroup = { label: string; items: { label: string; onClick: () => void }[] };

export function ChartActions({
  chart,
  onDownload,
  onDelete,
  onMeterChange,
  onLyricSizeChange,
  onPreviewOpen,
  groups,
}: {
  chart: Chart;
  onDownload: () => void;
  onDelete: () => void;
  onMeterChange: (value: string) => void;
  onLyricSizeChange: (value: number) => void;
  onPreviewOpen: () => void;
  groups: ActionGroup[];
}) {
  const router = useRouter();
  const { library } = useWorkspace();
  const { container, attachTrigger, refs, floatingStyles } = usePopup(240, 'bottom-end');
  const charts = chartsForSong(library.charts, chart.songId);
  const [detail, setDetail] = useState<'meter' | 'lyrics' | null>(null);
  const [draft, setDraft] = useState('');
  const itemClass = `${selector.item} ${styles.item}`;
  const valid = validMeter(draft);
  function closeDetail() {
    setDetail(null);
    const trigger = refs.reference.current;
    if (trigger instanceof HTMLElement) trigger.focus();
  }
  function openDetail(value: 'meter' | 'lyrics') {
    setDraft(value === 'lyrics' ? String(chart.content.lyricSize ?? 18) : chart.content.meter);
    setDetail(value);
  }
  return (
    <div className="chart-actions">
      <Menu>
        {({ close, open }) => (
          <>
            <MenuButton
              ref={attachTrigger}
              className="icon-button sheet-icon"
              aria-label="More chart actions"
              title="More chart actions"
            >
              <MoreHorizontal size={16} aria-hidden="true" />
            </MenuButton>
            {container &&
              createPortal(
                <MenuItems
                  transition
                  inert={!open}
                  aria-hidden={!open}
                  ref={refs.setFloating}
                  style={floatingStyles}
                  modal={false}
                  className={`chart-actions-panel ${selector.content} ${styles.panel}`}
                  aria-label="More chart actions"
                >
                  <div role="group" aria-label="Song" className={styles.group}>
                    <p className={styles.heading}>Song</p>
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => {
                        close();
                        const trigger = refs.reference.current;
                        if (trigger instanceof HTMLElement) trigger.focus();
                        onPreviewOpen();
                      }}
                    >
                      <span>Tempo</span>
                      <span className={styles.value}>
                        {chart.content.bpm ? `${chart.content.bpm} BPM` : 'Not set'}
                      </span>
                    </MenuItem>
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => {
                        close();
                        const trigger = refs.reference.current;
                        if (trigger instanceof HTMLElement) trigger.focus();
                        onPreviewOpen();
                      }}
                    >
                      <Play size={15} aria-hidden="true" />
                      <span>Song preview</span>
                      <span className={styles.value}>30s</span>
                    </MenuItem>
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => openDetail('lyrics')}
                    >
                      <span>Lyric text size</span>
                      <span className={styles.value}>{chart.content.lyricSize ?? 18}px</span>
                    </MenuItem>
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => openDetail('meter')}
                    >
                      <span>Time signature</span>
                      <span className={styles.value}>{chart.content.meter || 'Not set'}</span>
                    </MenuItem>
                  </div>
                  {groups
                    .filter((group) => group.items.length)
                    .map((group) => (
                      <div
                        key={group.label}
                        role="group"
                        aria-label={group.label}
                        className={styles.group}
                      >
                        <p className={styles.heading}>{group.label}</p>
                        {group.items.map((item) => (
                          <MenuItem
                            key={item.label}
                            as="button"
                            type="button"
                            className={itemClass}
                            onClick={() => {
                              close();
                              item.onClick();
                            }}
                          >
                            {item.label}
                          </MenuItem>
                        ))}
                      </div>
                    ))}
                  <div role="group" aria-label="Arrangements" className={styles.group}>
                    <p className={styles.heading}>Arrangements</p>
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => router.push(songHubHref(chart.songId, chart.id))}
                    >
                      <Layers size={16} aria-hidden="true" />
                      <span>Browse arrangements</span>
                      <span className={styles.value}>{charts.length}</span>
                    </MenuItem>
                  </div>
                  <div role="group" aria-label="Project" className={styles.group}>
                    <p className={styles.heading}>Project</p>
                    <MenuItem as="button" type="button" className={itemClass} onClick={onDownload}>
                      <Download size={16} aria-hidden="true" />
                      <span>Download project</span>
                    </MenuItem>
                    <MenuItem
                      as="button"
                      type="button"
                      className={`${itemClass} ${styles.destructive}`}
                      onClick={() => {
                        close();
                        const trigger = refs.reference.current;
                        if (trigger instanceof HTMLElement) trigger.focus();
                        onDelete();
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      <span>Delete chart</span>
                    </MenuItem>
                  </div>
                </MenuItems>,
                container,
              )}
          </>
        )}
      </Menu>
      {detail === 'lyrics' && (
        <Modal title="Lyric text size" onClose={closeDetail} initialFocus="input">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onLyricSizeChange(Number(draft));
              closeDetail();
            }}
          >
            <LyricSizeSlider value={Number(draft)} onChange={(value) => setDraft(String(value))} />
            <p className="lyric-size-sample" style={{ fontSize: `${draft}px` }}>
              {chart.source.lines[0]?.text || 'Lyric text size'}
            </p>
            <div className="button-row end">
              <Button onClick={closeDetail}>Cancel</Button>
              <Button type="submit" kind="primary">
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {detail === 'meter' && (
        <Modal title="Time signature" onClose={closeDetail} initialFocus="input">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid) return;
              onMeterChange(draft);
              closeDetail();
            }}
          >
            <Field label="Time signature" hint="For example, 4/4 or 6/8. Leave empty to clear.">
              <input
                value={draft}
                maxLength={12}
                placeholder="4/4"
                aria-invalid={!valid}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
            <div className="button-row end">
              <Button onClick={closeDetail}>Cancel</Button>
              <Button type="submit" kind="primary" disabled={!valid}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

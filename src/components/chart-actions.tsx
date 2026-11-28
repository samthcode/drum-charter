'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { Check, Download, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { chartDisplayNames, chartsForSong } from '@/lib/chart-names';
import { validMeter, type Chart } from '@/lib/model';
import { Button, Field, Modal, numeric } from './ui';
import { usePopup } from './use-popup';
import { useWorkspace } from './workspace';
import { useOpenChart } from './use-open-chart';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

type ActionGroup = { label: string; items: { label: string; onClick: () => void }[] };

export function ChartActions({
  chart,
  onDownload,
  onDelete,
  onMeterChange,
  onBpmChange,
  groups,
}: {
  chart: Chart;
  onDownload: () => void;
  onDelete: () => void;
  onMeterChange: (value: string) => void;
  onBpmChange: (value: number | null) => void;
  groups: ActionGroup[];
}) {
  const router = useRouter();
  const { library } = useWorkspace();
  const { newArrangement } = useOpenChart();
  const { container, attachTrigger, refs, floatingStyles } = usePopup(240, 'bottom-end');
  const charts = chartsForSong(library.charts, chart.songId);
  const labels = chartDisplayNames(library.charts);
  const [detail, setDetail] = useState<'tempo' | 'meter' | null>(null);
  const [draft, setDraft] = useState('');
  const itemClass = `${selector.item} ${styles.item}`;
  const valid =
    detail === 'tempo' ? draft.trim() === '' || numeric(draft) !== null : validMeter(draft);
  function closeDetail() {
    setDetail(null);
    const trigger = refs.reference.current;
    if (trigger instanceof HTMLElement) trigger.focus();
  }
  function openDetail(value: 'tempo' | 'meter') {
    setDraft(value === 'tempo' ? String(chart.content.bpm ?? '') : chart.content.meter);
    setDetail(value);
  }
  return (
    <div className="chart-actions">
      <Menu>
        {({ close }) => (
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
                  ref={refs.setFloating}
                  style={floatingStyles}
                  modal={false}
                  className={`chart-actions-panel ${selector.content} ${styles.panel}`}
                  aria-label="More chart actions"
                >
                  <div role="group" aria-label="Song" className={styles.group}>
                    <p className={styles.heading}>Song</p>
                    {chart.content.bpm !== null && (
                      <MenuItem
                        as="button"
                        type="button"
                        className={itemClass}
                        onClick={() => openDetail('tempo')}
                      >
                        <span>Tempo</span>
                        <span className={styles.value}>{chart.content.bpm} BPM</span>
                      </MenuItem>
                    )}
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
                            onClick={item.onClick}
                          >
                            {item.label}
                          </MenuItem>
                        ))}
                      </div>
                    ))}
                  <div role="group" aria-label="Arrangements" className={styles.group}>
                    <p className={styles.heading}>Arrangements</p>
                    {charts.length > 1 &&
                      charts.map((item) => (
                        <MenuItem
                          key={item.id}
                          as="button"
                          type="button"
                          className={itemClass}
                          aria-current={item.id === chart.id ? 'true' : undefined}
                          onClick={() => {
                            if (item.id !== chart.id) router.push(`/charts/${item.id}/edit`);
                          }}
                        >
                          <span>{labels.get(item.id)}</span>
                          {item.id === chart.id && <Check size={16} aria-hidden="true" />}
                        </MenuItem>
                      ))}
                    <MenuItem
                      as="button"
                      type="button"
                      className={itemClass}
                      onClick={() => newArrangement(chart.songId)}
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>New arrangement</span>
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
      {detail && (
        <Modal
          title={detail === 'tempo' ? 'Change tempo' : 'Time signature'}
          onClose={closeDetail}
          initialFocus="input"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid) return;
              if (detail === 'tempo') onBpmChange(numeric(draft.trim()));
              else onMeterChange(draft);
              closeDetail();
            }}
          >
            <Field
              label={detail === 'tempo' ? 'Tempo' : 'Time signature'}
              hint={
                detail === 'tempo'
                  ? 'Beats per minute. Leave empty to clear.'
                  : 'For example, 4/4 or 6/8. Leave empty to clear.'
              }
            >
              <input
                value={draft}
                inputMode={detail === 'tempo' ? 'decimal' : 'text'}
                maxLength={12}
                placeholder={detail === 'tempo' ? 'BPM' : '4/4'}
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

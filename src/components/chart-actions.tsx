'use client';

import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { Check, Copy, Download, ExternalLink, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { chartDisplayNames, chartsForSong } from '@/lib/chart-names';
import { validMeter, type Chart } from '@/lib/model';
import { usePopup } from './use-popup';
import { useWorkspace } from './workspace';
import { useOpenChart } from './use-open-chart';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

export function ChartActions({
  chart,
  view = 'edit',
  onDuplicate,
  onDownload,
  onDelete,
  sourceUrl,
  meter,
  onMeterChange,
  items,
}: {
  chart: Chart;
  view?: 'edit' | 'export';
  onDuplicate?: () => void;
  onDownload?: () => void;
  onDelete?: () => void;
  sourceUrl?: string;
  meter?: string;
  onMeterChange?: (value: string) => void;
  items?: { label: string; onClick: () => void; disabled?: boolean }[];
}) {
  const router = useRouter();
  const { library } = useWorkspace();
  const { newArrangement } = useOpenChart();
  const { container, attachTrigger, refs, floatingStyles } = usePopup(240, 'bottom-end');
  const charts = chartsForSong(library.charts, chart.songId);
  const labels = chartDisplayNames(library.charts);
  const itemClass = `${selector.item} ${styles.item}`;
  return (
    <div className="chart-actions">
      <Menu>
        {({ open, close }) => (
          <>
            <MenuButton
              ref={attachTrigger}
              className="icon-button sheet-icon"
              aria-label="More chart actions"
              title="More chart actions"
            >
              <MoreHorizontal size={16} aria-hidden="true" />
            </MenuButton>
            {open &&
              container &&
              createPortal(
                <MenuItems
                  ref={refs.setFloating}
                  style={floatingStyles}
                  modal={false}
                  className={`chart-actions-panel ${selector.content} ${styles.panel}`}
                  aria-label="More chart actions"
                >
                  {charts.map((item) => (
                    <MenuItem
                      key={item.id}
                      as="button"
                      type="button"
                      className={itemClass}
                      aria-current={item.id === chart.id ? 'true' : undefined}
                      onClick={() => {
                        if (item.id !== chart.id) router.push(`/charts/${item.id}/${view}`);
                      }}
                    >
                      <span>{labels.get(item.id)}</span>
                      {item.id === chart.id && <Check size={16} aria-hidden="true" />}
                    </MenuItem>
                  ))}
                  {onMeterChange && (
                    <div className={styles.meter}>
                      <label htmlFor={`chart-meter-${chart.id}`}>Time signature</label>
                      <input
                        id={`chart-meter-${chart.id}`}
                        maxLength={12}
                        value={meter ?? ''}
                        placeholder="4/4"
                        aria-invalid={meter !== undefined && !validMeter(meter)}
                        onChange={(event) => onMeterChange(event.target.value)}
                        onKeyDown={(event) => event.stopPropagation()}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </div>
                  )}
                  <MenuItem
                    as="button"
                    type="button"
                    className={itemClass}
                    onClick={() => newArrangement(chart.songId)}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>New arrangement</span>
                  </MenuItem>
                  {onDuplicate && (
                    <MenuItem as="button" type="button" className={itemClass} onClick={onDuplicate}>
                      <Copy size={16} aria-hidden="true" />
                      <span>Duplicate chart</span>
                    </MenuItem>
                  )}
                  {items?.map((item) => (
                    <MenuItem
                      key={item.label}
                      as="button"
                      type="button"
                      className={itemClass}
                      disabled={item.disabled}
                      onClick={item.onClick}
                    >
                      <span>{item.label}</span>
                    </MenuItem>
                  ))}
                  {onDownload && (
                    <MenuItem as="button" type="button" className={itemClass} onClick={onDownload}>
                      <Download size={16} aria-hidden="true" />
                      <span>Download project</span>
                    </MenuItem>
                  )}
                  {sourceUrl && (
                    <MenuItem
                      as="a"
                      href={sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={itemClass}
                    >
                      <ExternalLink size={16} aria-hidden="true" />
                      <span>Source recording</span>
                    </MenuItem>
                  )}
                  {onDelete && (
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
                  )}
                </MenuItems>,
                container,
              )}
          </>
        )}
      </Menu>
    </div>
  );
}

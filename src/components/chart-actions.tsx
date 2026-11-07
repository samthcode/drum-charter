'use client';

import { createPortal } from 'react-dom';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { Copy, Download, ExternalLink, MoreHorizontal, Palette, Trash2 } from 'lucide-react';
import { usePopup } from './use-popup';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

export function ChartActions({
  onDuplicate,
  onDownload,
  onDelete,
  onCustomizeLook,
  sourceUrl,
}: {
  onDuplicate: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onCustomizeLook: () => void;
  sourceUrl?: string;
}) {
  const { container, attachTrigger, refs, floatingStyles } = usePopup(224, 'bottom-end');
  const itemClass = `${selector.item} ${styles.item}`;
  return (
    <div className="chart-actions">
      <Menu>
        {({ open, close }) => (
          <>
            <MenuButton
              ref={attachTrigger}
              className="button button-ghost"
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
                  <MenuItem as="button" type="button" className={itemClass} onClick={onDuplicate}>
                    <Copy size={16} aria-hidden="true" />
                    <span>Duplicate chart</span>
                  </MenuItem>
                  <MenuItem as="button" type="button" className={itemClass} onClick={onDownload}>
                    <Download size={16} aria-hidden="true" />
                    <span>Download project</span>
                  </MenuItem>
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
                  <MenuItem
                    as="button"
                    type="button"
                    className={itemClass}
                    onClick={onCustomizeLook}
                  >
                    <Palette size={16} aria-hidden="true" />
                    <span>Customize chart look</span>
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
                </MenuItems>,
                container,
              )}
          </>
        )}
      </Menu>
    </div>
  );
}

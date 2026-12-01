'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { MoreHorizontal } from 'lucide-react';
import { usePopup } from './use-popup';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

export type ActionMenuItem = {
  label: string;
  icon?: ReactNode;
  value?: ReactNode;
  destructive?: boolean;
  restoreFocus?: boolean;
  onClick: () => void;
};

export type ActionMenuGroup = {
  label?: string;
  items: ActionMenuItem[];
};

/** Shared floating action menu with portal positioning and safe focus restoration. */
export function ActionMenu({
  label,
  groups,
  className = '',
  triggerClassName = 'icon-button',
  panelClassName = '',
  minWidth = 210,
  placement = 'bottom-end',
  iconSize = 18,
  triggerRef,
}: {
  label: string;
  groups: ActionMenuGroup[];
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
  minWidth?: number;
  placement?: 'bottom-start' | 'bottom-end';
  iconSize?: number;
  triggerRef?: (node: HTMLButtonElement | null) => void;
}) {
  const { container, attachTrigger, refs, floatingStyles } = usePopup(minWidth, placement);
  const itemClass = `${selector.item} ${styles.item}`;
  const visibleGroups = groups.filter((group) => group.items.length > 0);
  if (!visibleGroups.length) return null;

  return (
    <div className={className || undefined}>
      <Menu>
        {({ close, open }) => (
          <>
            <MenuButton
              ref={(node: HTMLButtonElement | null) => {
                attachTrigger(node);
                triggerRef?.(node);
              }}
              className={triggerClassName}
              aria-label={label}
              title={label}
            >
              <MoreHorizontal size={iconSize} aria-hidden="true" />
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
                  className={`${selector.content} ${styles.panel} ${panelClassName}`}
                  aria-label={label}
                >
                  {visibleGroups.map((group, index) => (
                    <div
                      key={group.label ?? index}
                      role="group"
                      aria-label={group.label ?? label}
                      className={group.label ? styles.group : undefined}
                    >
                      {group.label && <p className={styles.heading}>{group.label}</p>}
                      {group.items.map((item) => (
                        <MenuItem
                          key={item.label}
                          as="button"
                          type="button"
                          className={`${itemClass} ${item.destructive ? styles.destructive : ''}`}
                          onClick={() => {
                            close();
                            if (item.restoreFocus !== false) {
                              const trigger = refs.reference.current;
                              if (trigger instanceof HTMLElement) trigger.focus();
                            }
                            item.onClick();
                          }}
                        >
                          {item.icon}
                          <span>{item.label}</span>
                          {item.value !== undefined && (
                            <span className={styles.value}>{item.value}</span>
                          )}
                        </MenuItem>
                      ))}
                    </div>
                  ))}
                </MenuItems>,
                container,
              )}
          </>
        )}
      </Menu>
    </div>
  );
}

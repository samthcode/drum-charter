'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { Check, MoreHorizontal } from 'lucide-react';
import { usePopup } from './use-popup';
import selector from './select.module.css';
import styles from './chart-actions.module.css';

export type ActionMenuItem = {
  label: string;
  icon?: ReactNode;
  value?: ReactNode;
  /** A second line under the label. */
  description?: string;
  /** Marks the current choice in a set with a tick. */
  checked?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  restoreFocus?: boolean;
  /** Opens a sheet of its own, so a sheet offering this action morphs into it. */
  opensSheet?: boolean;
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
  minWidth = 232,
  placement = 'bottom-end',
  iconSize = 18,
  triggerRef,
  trigger,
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
  /** Trigger content in place of the ellipsis icon. */
  trigger?: ReactNode;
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
              {trigger ?? <MoreHorizontal size={iconSize} aria-hidden="true" />}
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
                          disabled={item.disabled}
                          className={`${itemClass} ${item.destructive ? styles.destructive : ''}`}
                          aria-current={item.checked || undefined}
                          onClick={() => {
                            close();
                            if (item.restoreFocus !== false) {
                              const trigger = refs.reference.current;
                              if (trigger instanceof HTMLElement)
                                trigger.focus({ preventScroll: true });
                            }
                            item.onClick();
                          }}
                        >
                          {item.icon}
                          {item.description ? (
                            <span className={styles.stack}>
                              <span className={styles.label}>{item.label}</span>
                              <small>{item.description}</small>
                            </span>
                          ) : (
                            <span>{item.label}</span>
                          )}
                          {item.value !== undefined && (
                            <span className={styles.value}>{item.value}</span>
                          )}
                          {item.checked && (
                            <Check size={15} className={styles.check} aria-hidden="true" />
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

'use client';

import { Fragment, type ReactNode } from 'react';
import { ActionMenu } from './action-menu';
import { useHoldPress } from './use-hold-press';
import styles from './score-tools.module.css';

/** Something to do, as a button in the row or a tile in the menu. */
export type Tool = {
  /** In full, for a screen reader and the tooltip. */
  label: string;
  /** A word or two, under its glyph. */
  name: string;
  glyph: ReactNode;
  /** Whether it is on, for one that stays on. */
  on?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  /** The drum family it works with. */
  family?: string;
  onClick: () => void;
  onHold?: () => void;
};
export type ToolGroup = {
  label: string;
  tools?: readonly Tool[];
  /** Each with its name: the verbs under their icons, or words with no icon at all. */
  shows?: 'names' | 'words';
  /** Buttons that look after themselves. */
  children?: ReactNode;
};

function ToolButton({ tool, shows }: { tool: Tool; shows: ToolGroup['shows'] }) {
  const { handlers } = useHoldPress({
    enabled: !!tool.onHold,
    onTrigger: () => tool.onHold?.(),
  });
  return (
    <button
      type="button"
      aria-label={tool.label}
      title={tool.label}
      aria-pressed={tool.on}
      disabled={tool.disabled}
      data-fam={tool.family}
      onClick={tool.onClick}
      {...handlers}
    >
      {shows !== 'words' && tool.glyph}
      {shows && <small aria-hidden="true">{tool.name}</small>}
    </button>
  );
}

const Dots = () => (
  <span className={styles.dots} aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

/** One row of tools at one height, whatever it holds, so nothing above it moves. The menu at its
 * end has the rest, as tiles that keep their places. */
export function ScoreTools({
  label,
  shape,
  groups,
  menu,
  concise,
  across,
  children,
}: {
  label: string;
  /** Along the bottom, down the side of a phone on its side, or in rows under a video. */
  shape: 'row' | 'tall' | 'stack';
  groups: readonly ToolGroup[];
  menu?: readonly { label: string; tools: readonly Tool[] }[];
  /** Leaves out of the menu what the row has room for. */
  concise?: boolean;
  /** Eight tiles to a row of the menu, where there is the width but not the height. */
  across?: boolean;
  /** After the groups. The menu keeps the very end, so it is always in one place. */
  children?: ReactNode;
}) {
  const inRow = concise && new Set(groups.flatMap((g) => g.tools?.map((t) => t.label) ?? []));
  const more = menu && (
    <ActionMenu
      label="More tools"
      className={styles.more}
      triggerClassName=""
      panelClassName={`${styles.tiles} ${styles.menu} ${across ? styles.across : ''}`}
      minWidth={across ? 508 : 340}
      // Under a video it opens over the music, because nothing may cover the player.
      placement={shape === 'stack' ? 'bottom-start' : 'bottom-end'}
      trigger={<Dots />}
      groups={menu.map((group) => ({
        label: group.label,
        items: group.tools
          .filter((tool) => !inRow || !inRow.has(tool.label))
          .map((tool) => ({
            label: tool.name,
            icon: (
              <span className={styles.glyph} data-fam={tool.family} aria-hidden="true">
                {tool.glyph}
              </span>
            ),
            checked: tool.on,
            disabled: tool.disabled,
            destructive: tool.destructive,
            onClick: tool.onClick,
          })),
      }))}
    />
  );
  return (
    <div className={styles.tools} data-shape={shape} role="group" aria-label={label}>
      {groups.map((group, i) => (
        <Fragment key={group.label}>
          {!!i && <span className={styles.rule} aria-hidden="true" />}
          <div
            className={styles.group}
            role="group"
            aria-label={group.label}
            data-shows={group.shows}
          >
            {group.tools?.map((tool) => (
              <ToolButton key={tool.label} tool={tool} shows={group.shows} />
            ))}
            {group.children}
            {shape === 'stack' && i === groups.length - 1 && (
              <>
                {children}
                {more}
              </>
            )}
          </div>
        </Fragment>
      ))}
      {shape !== 'stack' && (
        <>
          {children}
          {more}
        </>
      )}
    </div>
  );
}

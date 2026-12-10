import { describe, expect, it } from 'vitest';
import { partitionChartActions, type ActionPlacement } from './chart-action-pages';

const item = (label: string, placement?: ActionPlacement) => ({ label, placement });

describe('partitionChartActions', () => {
  const groups = [
    {
      label: 'Chart',
      items: [item('Gig mode', 'tile'), item('Confirm estimated bars', 'primary')],
    },
    { label: 'History', items: [item('Undo', 'primary'), item('Redo', 'primary')] },
    {
      label: 'Lyrics',
      items: [item('Edit lyrics', 'tile'), item('Find lyrics'), item('Re-detect from lyrics')],
    },
  ];

  it('places every action exactly once across both pages', () => {
    const pages = partitionChartActions(groups, 1);
    const placed = [
      ...pages.tiles,
      ...pages.primary,
      ...pages.groups.flatMap((group) => group.items),
    ].map((action) => action.label);
    const input = groups.flatMap((group) => group.items).map((action) => action.label);
    expect([...placed].sort()).toEqual([...input].sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it('caps tiles, moves surplus tiles to the top of the list and keeps page-2 groups in order', () => {
    const pages = partitionChartActions(groups, 1);
    expect(pages.tiles.map((action) => action.label)).toEqual(['Gig mode']);
    expect(pages.primary.map((action) => action.label)).toEqual([
      'Edit lyrics',
      'Confirm estimated bars',
      'Undo',
      'Redo',
    ]);
    expect(pages.groups).toEqual([
      { label: 'Lyrics', items: [item('Find lyrics'), item('Re-detect from lyrics')] },
    ]);
  });

  it('promotes the next tile request when an earlier one is absent', () => {
    const pages = partitionChartActions([groups[2]], 1);
    expect(pages.tiles.map((action) => action.label)).toEqual(['Edit lyrics']);
  });
});

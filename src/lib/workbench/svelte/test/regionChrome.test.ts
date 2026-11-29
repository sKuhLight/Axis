import { describe, expect, it } from 'vitest';
import type { DockNode, PanelInstance } from '../../core';
import { dockSubtreePanelIds, regionStripLabel } from '../regionChrome';

const panel = (id: string, extra: Partial<PanelInstance> = {}): PanelInstance => ({ id, type: `t.${id}`, title: id, ...extra });

const stack = (id: string, panelIds: string[]) => ({ kind: 'tabs' as const, id, panelIds, activePanelId: panelIds[0] });
const split = (id: string, axis: 'horizontal' | 'vertical', children: DockNode[]): DockNode => ({
  kind: 'split',
  id,
  axis,
  children,
  ratio: children.map(() => 1 / children.length)
});

describe('dockSubtreePanelIds', () => {
  it('lists a stack’s tabs, and a split’s stacks depth-first in layout order', () => {
    expect(dockSubtreePanelIds(null)).toEqual([]);
    expect(dockSubtreePanelIds(stack('s', ['a', 'b']))).toEqual(['a', 'b']);
    const node = split('outer', 'vertical', [split('top', 'horizontal', [stack('t1', ['a']), stack('t2', ['b'])]), stack('t3', ['c'])]);
    expect(dockSubtreePanelIds(node)).toEqual(['a', 'b', 'c']);
  });

  it('returns a copy: callers cannot mutate the dock tree', () => {
    const node = stack('s', ['a']);
    expect(dockSubtreePanelIds(node)).not.toBe(node.panelIds);
  });
});

describe('regionStripLabel', () => {
  it('joins every panel title of the region, like a collapsed stack strip', () => {
    const node = split('s', 'vertical', [stack('t1', ['a', 'b']), stack('t2', ['c'])]);
    const panels = {
      a: panel('a', { title: 'Block Editor' }),
      b: panel('b', { title: 'Scenes' }),
      c: panel('c', { title: 'History' })
    };
    expect(regionStripLabel({ region: 'right', node, panels })).toBe('Block Editor · Scenes · History');
  });

  it('falls back per panel to its type when it has no title', () => {
    const node = stack('s', ['a', 'b']);
    const panels = { a: { ...panel('a'), title: undefined, type: 't.blockEditor' }, b: panel('b', { title: 'History' }) };
    expect(regionStripLabel({ region: 'left', node, panels })).toBe('t.blockEditor · History');
  });

  it('falls back to the region name when the region holds no panels', () => {
    expect(regionStripLabel({ region: 'bottom', node: null, panels: {} })).toBe('bottom');
    expect(regionStripLabel({ region: 'right', node: split('s', 'horizontal', []), panels: {} })).toBe('right');
    // A panel missing from the map still shows its id rather than nothing at all.
    expect(regionStripLabel({ region: 'left', node: stack('s', ['gone']), panels: {} })).toBe('gone');
  });
});

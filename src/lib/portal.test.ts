// The `portal` action: the drag ghost must leave its component subtree, because a transformed ancestor
// becomes the containing block of a `position: fixed` descendant (the retracting Quick Build sidecar) and an
// `overflow: hidden` ancestor clips it. Node-env test with minimal fake nodes — no DOM is available here.
import { describe, expect, it } from 'vitest';
import { portal } from './portal';

class FakeNode {
  parentNode: FakeNode | null = null;
  children: FakeNode[] = [];
  appendChild(child: FakeNode): void {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.children.push(child);
    child.parentNode = this;
  }
  removeChild(child: FakeNode): void {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    if (child.parentNode === this) child.parentNode = null;
  }
}

const node = (): FakeNode & HTMLElement => new FakeNode() as FakeNode & HTMLElement;

describe('portal action', () => {
  it('appends the node to the target on mount', () => {
    const target = node();
    const el = node();
    portal(el, target);
    expect(target.children).toEqual([el]);
    expect(el.parentNode).toBe(target);
  });

  it('moves a node that already has a parent (a ghost rendered inside a card)', () => {
    const card = node();
    const el = node();
    card.appendChild(el);
    const target = node();
    portal(el, target);
    expect(card.children).toEqual([]);
    expect(target.children).toEqual([el]);
  });

  it('removes the node on destroy, and a second destroy is a no-op', () => {
    const target = node();
    const el = node();
    const action = portal(el, target);
    action.destroy();
    expect(target.children).toEqual([]);
    expect(el.parentNode).toBeNull();
    expect(() => action.destroy()).not.toThrow();
  });

  it('leaves a node alone when it was re-parented before destroy', () => {
    const target = node();
    const other = node();
    const el = node();
    const action = portal(el, target);
    other.appendChild(el);
    action.destroy();
    expect(other.children).toEqual([el]);
    expect(target.children).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// M8c block favourite contract (restored after the M10 fix round): the widget is a real drag source with the
// instance token, a disabled empty state, its stable DOM hook and an always-visible label ("No block" while
// empty). Components are never mounted in the node suite, so the markup contract is read from the source.
const WIDGET = readFileSync(new URL('../widgets/AxisWorkbenchWidget.svelte', import.meta.url), 'utf8');
const branch = WIDGET.slice(WIDGET.indexOf("kind === 'blockFavorite'"), WIDGET.indexOf("kind === 'view'"));

describe('axis.blockFavorite widget (M8c contract)', () => {
  it('carries the DOM hook with the slug.instance value (empty while empty)', () => {
    expect(branch).toContain('data-block-favorite={favorite.slug ? `${favorite.slug}.${favorite.instance}` : \'\'}');
    expect(branch).not.toMatch(/data-block-favorite\s*\n/); // no bare attribute for automation to key on
  });

  it('the instance token only exists for a set favourite; the empty state has no token at all', () => {
    expect(branch).toContain('{#if favorite.slug}<span class="mono token">{favorite.instance}</span>{/if}');
    // no unconditional token (the M10 restore briefly rendered a placeholder glyph)
    expect(branch.match(/<span class="mono token">/g)!.length).toBe(1);
  });

  it('the empty state is disabled and says "No block"; a set favourite shows its label', () => {
    expect(branch).toContain('disabled={!favorite.slug}');
    expect(branch).toContain("{favorite.slug ? favorite.label : 'No block'}");
    expect(branch).not.toContain('Drop a block');
    // the label is not hidden by the mini size any more (the contract asks for an always-visible label)
    expect(branch).not.toMatch(/\{#if !mini\}<span class="fav-label"/);
  });

  it('stays a drag source: the payload, the arm-on-click and the dragend guard are intact', () => {
    expect(branch).toContain("event.dataTransfer?.setData(QUICK_BUILD_DRAG_MIME, JSON.stringify(favorite))");
    expect(branch).toContain('quickBuild.startFavoriteDrag(favorite)');
    expect(branch).toContain('ondragend={() => quickBuild.endDrag()}');
    expect(branch).toContain('quickBuild.armBlock(favorite, { x: event.clientX, y: event.clientY })');
    expect(branch).toContain('draggable={!!favorite.slug}');
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const STORE = readFileSync(new URL('./quickBuild.svelte.ts', import.meta.url), 'utf8');
const FLYOUT = readFileSync(new URL('./QuickBuildFlyout.svelte', import.meta.url), 'utf8');
const SHELL = readFileSync(new URL('./PaletteShell.svelte', import.meta.url), 'utf8');

describe('Quick Build drag: the flyout stays mounted, the scrim lets events through (M9 D fix)', () => {
  it('startDrag flags the drag and does NOT close the flyout (the drag source must stay mounted)', () => {
    expect(STORE).toMatch(/startDrag\(card: QuickBuildCardView\): void \{[\s\S]{0,200}this\.dragging = true/);
    expect(STORE).not.toContain('requestAnimationFrame(close)');
    // no stray "open = false" inside startDrag
    const start = STORE.slice(STORE.indexOf('startDrag(card'), STORE.indexOf('hoverCell'));
    expect(start).not.toContain('this.open = false');
  });

  it('endDrag and drop clear the flag; the sidecar stays open (✕ / Esc close it); hover feeds the preview', () => {
    expect(STORE).toMatch(/endDrag\(\): void \{[\s\S]{0,180}this\.#clearDrag\(\);/);
    expect(STORE).toMatch(/drop\(row: number, col: number\): void \{[\s\S]{0,260}this\.#clearDrag\(\)/);
    expect(STORE).toMatch(/hoverCell\([\s\S]{0,160}this\.pointerHover\(/);
    // window-level safety: armed only while dragging, cleared by endDrag/drop
    expect(STORE).toMatch(/#armDragSafety\(\): void \{[\s\S]{0,260}addEventListener\('dragend', clear\)/);
    expect(STORE).toMatch(/#clearDrag\(\): void \{[\s\S]{0,160}this\.dragging = false/);
    // neither an ended drag nor a drop closes the sidecar (only ✕ / Esc do)
    const end = STORE.slice(STORE.indexOf('endDrag()'), STORE.indexOf('export const quickBuild'));
    expect(end).not.toContain('this.open = false');
    const drop = STORE.slice(STORE.indexOf('drop(row: number, col: number)'), STORE.indexOf('endDrag()'));
    expect(drop).not.toContain('this.open = false');
  });

  it('the Quick Build sidecar is scrim-less and non-blocking (M12 replaced the pass-through overlay)', () => {
    expect(FLYOUT).toContain('sidecar');
    expect(FLYOUT).not.toContain('passThrough');
    // the pass-through prop had no caller left (its `.bg.pass-through .card` rule was also overridden by
    // the sidecar rule), so it is gone: the sidecar wrapper itself is the only inert part.
    expect(SHELL).not.toContain('passThrough');
    expect(SHELL).not.toContain('pass-through');
    expect(SHELL).toMatch(/\.bg\.sidecar \{[\s\S]{0,320}pointer-events: none/);
  });
});

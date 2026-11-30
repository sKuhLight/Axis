import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// M11 slice A seam: BeSurface no longer mounts the board itself - it renders ParamBoard and hands it the
// board bridge; ParamBoard mounts BeBoard and fills that bridge from its own instance (and makes it inert
// again on unmount). Slice B mounts the same component from the custom panel, so this seam must not drift.
const SURFACE = readFileSync(new URL('./BeSurface.svelte', import.meta.url), 'utf8');
const BOARD = readFileSync(new URL('./ParamBoard.svelte', import.meta.url), 'utf8');
const API = readFileSync(new URL('./beBoardApi.ts', import.meta.url), 'utf8');
const CONTROL = readFileSync(new URL('./BeControl.svelte', import.meta.url), 'utf8');
const HOST = readFileSync(new URL('./beHost.ts', import.meta.url), 'utf8');

describe('ParamBoard seam (M11 slice A)', () => {
  it('BeSurface renders ParamBoard with the bridge and does not mount BeBoard itself', () => {
    expect(SURFACE).toContain("import ParamBoard from './ParamBoard.svelte'");
    expect(SURFACE).toContain('<ParamBoard');
    expect(SURFACE).toContain('api={boardRef}');
    expect(SURFACE).toContain("import { createBeBoardApi } from './beBoardApi'");
    expect(SURFACE).not.toContain("import BeBoard from './BeBoard.svelte'");
    expect(SURFACE).not.toMatch(/<BeBoard\b/);
  });

  it('ParamBoard is the one that mounts BeBoard and fills the api from its own instance', () => {
    expect(BOARD).toContain("import BeBoard from './BeBoard.svelte'");
    expect(BOARD).toContain('bind:this={boardRef}');
    expect(BOARD).toMatch(/const b = boardRef;[\s\S]{0,600}api\.clientHeight = \(\) => b\.clientHeight\(\)/);
    expect(BOARD).toContain('api.scrollToPage = (page, smooth) => b.scrollToPage(page, smooth)');
  });

  it('the api goes back to inert on unmount (no closure keeps the destroyed board alive)', () => {
    expect(BOARD).toContain('return () => Object.assign(api, createBeBoardApi())');
    expect(BOARD).toContain("import { createBeBoardApi, type BeBoardApi } from './beBoardApi'");
    // the inert height is null (not a stale number), so the surface keeps its `?? bodyH` fallback
    expect(API).toMatch(/clientHeight\(\): number \| null/);
    expect(API).toContain('clientHeight: () => null');
    expect(SURFACE).toContain('boardRef.clientHeight() ?? bodyH');
  });

  it('one board-geometry builder for both surfaces (M11 B1)', () => {
    const LAYOUT = readFileSync(new URL('./boardLayout.ts', import.meta.url), 'utf8');
    expect(LAYOUT).toContain('export function buildEditorBoardLayout');
    expect(LAYOUT).toContain('layoutEditor(');
    expect(LAYOUT).toContain('pageItems(');
    expect(SURFACE).toContain("import { buildEditorBoardLayout } from './boardLayout'");
    expect(SURFACE).toContain('buildEditorBoardLayout({');
    expect(SURFACE).toContain('const pages = $derived(built.pages)');
    // the surface keeps no second geometry of its own
    expect(SURFACE).not.toContain('layoutEditor(');
  });

  it('the two opt-in tile hooks exist and are inert without a host (block editor unchanged)', () => {
    expect(HOST).toContain('actionPress?(item: BeItem, ctl: BeCtl): void');
    expect(HOST).toContain('tileDrag?(item: BeItem, ctl: BeCtl): { mime: string; data: string; start?: () => void } | null');
    expect(CONTROL).toContain('const dragSpec = $derived(ctl && !div ? (host.tileDrag?.(item, ctl) ?? null) : null)');
    expect(CONTROL).toContain('draggable={!!dragSpec}');
    expect(CONTROL).toContain('else if (host.actionPress) host.actionPress(item, ctl);');
    expect(CONTROL).toContain('dragSpec.start?.()');
    expect(CONTROL).toContain('else host.bypass();');
  });
});

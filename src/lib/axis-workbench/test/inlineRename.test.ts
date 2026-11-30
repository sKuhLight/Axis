import { describe, expect, it } from 'vitest';
import { IDLE_RENAME, cancelRename, commitRename, createRenameState, startRename, targetUnchanged } from '../widgets/inlineRename';

describe('inline rename (preset / scene widgets)', () => {
  it('starts from the current value, trimmed, with editing on', () => {
    expect(startRename('  Lead  ')).toEqual({ editing: true, original: 'Lead', draft: 'Lead' });
    expect(startRename(null)).toEqual({ editing: true, original: '', draft: '' });
    expect(startRename(undefined).draft).toBe('');
  });

  it('commits the trimmed draft when it differs from the start value', () => {
    const result = commitRename(startRename('Lead'), '  Rhythm  ');
    expect(result.name).toBe('Rhythm');
    expect(result.state).toBe(IDLE_RENAME);
  });

  it('does nothing for an empty or whitespace-only draft', () => {
    expect(commitRename(startRename('Lead'), '').name).toBeNull();
    expect(commitRename(startRename('Lead'), '   ').name).toBeNull();
    expect(commitRename(startRename(''), '  ').name).toBeNull();
  });

  it('does nothing when the trimmed draft equals the start value', () => {
    expect(commitRename(startRename('Lead'), 'Lead').name).toBeNull();
    expect(commitRename(startRename(' Lead '), '  Lead  ').name).toBeNull();
  });

  it('cancels without a write and leaves an idle state alone', () => {
    expect(cancelRename(startRename('Lead'))).toBe(IDLE_RENAME);
    expect(cancelRename(IDLE_RENAME)).toBe(IDLE_RENAME);
  });

  it('commits once: the blur after Enter/Escape never writes again', () => {
    const first = commitRename(startRename('Lead'), 'Rhythm');
    expect(first.name).toBe('Rhythm');
    const second = commitRename(first.state, 'Rhythm');
    expect(second.name).toBeNull();
    expect(second.state).toBe(IDLE_RENAME);
  });

  it('hands out a fresh idle state per editor (no shared $state object)', () => {
    const a = createRenameState();
    const b = createRenameState();
    expect(a).toEqual(IDLE_RENAME);
    expect(a).not.toBe(IDLE_RENAME);
    expect(a).not.toBe(b);
    a.draft = 'typing';
    expect(b.draft).toBe('');
    expect(IDLE_RENAME.draft).toBe('');
  });

  it('refuses a scene at a target that moved under the open input', () => {
    expect(targetUnchanged(2, 2)).toBe(true);
    expect(targetUnchanged(2, 3)).toBe(false);
    expect(targetUnchanged(null, 2)).toBe(false);
  });
});

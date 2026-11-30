import { describe, expect, it } from 'vitest';
import { createBeBoardApi } from './beBoardApi';

// M11 slice A: the board-instance bridge. Before a board mounts (or in a host without one) it is inert, and
// every call stays a no-op - the surface's navigation and the arrange session call it unconditionally.
describe('beBoardApi', () => {
  it('is inert without a board: every call does nothing and clientHeight is null', () => {
    const api = createBeBoardApi();
    expect(() => {
      api.scrollToPage('Page 1', true);
      api.scrollToItem('Page 1', 'id', false);
      api.autoScroll(10, 20, 'right');
      api.holdPage('Page 1');
      api.focusBoard();
      api.revealItem('id');
      api.resetEdgeDwell();
    }).not.toThrow();
    expect(api.clientHeight()).toBeNull();
  });

  it('takes the mounted board functions (the caller replaces the fields, no wrapper needed)', () => {
    const api = createBeBoardApi();
    const calls: string[] = [];
    api.scrollToPage = (page, smooth) => calls.push(`page:${page}:${smooth}`);
    api.scrollToItem = (page, id) => calls.push(`item:${page}:${id}`);
    api.autoScroll = (px, py, toward) => calls.push(`scroll:${px},${py},${toward}`);
    api.holdPage = (page) => calls.push(`hold:${page}`);
    api.focusBoard = () => calls.push('focus');
    api.revealItem = (id) => calls.push(`reveal:${id}`);
    api.clientHeight = () => 240;
    api.resetEdgeDwell = () => calls.push('dwell');
    api.scrollToPage('EQ', false);
    api.scrollToItem('EQ', 'e1', true);
    api.autoScroll(1, 2, 'bottom');
    api.holdPage('EQ');
    api.focusBoard();
    api.revealItem('e2');
    api.resetEdgeDwell();
    expect(calls).toEqual(['page:EQ:false', 'item:EQ:e1', 'scroll:1,2,bottom', 'hold:EQ', 'focus', 'reveal:e2', 'dwell']);
    expect(api.clientHeight()).toBe(240);
  });
});

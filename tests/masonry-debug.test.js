import { describe, expect, it } from 'vitest';
import {
  JOURNAL_LIMIT, describePromotedCell, detectGaps, journalPush, moveSummary, passSignals,
} from '../src/masonry-debug.js';

const state = (width, columns, entries) => ({
  width, columns,
  keys: entries.map(([key]) => key),
  heights: new Map(entries),
});

describe('layout journal', () => {
  it('keeps only the newest entries as a ring buffer', () => {
    const list = [];
    for (let i = 0; i < JOURNAL_LIMIT + 3; i++) journalPush(list, { pass: i });
    expect(list).toHaveLength(JOURNAL_LIMIT);
    expect(list[0].pass).toBe(3);
    expect(list.at(-1).pass).toBe(JOURNAL_LIMIT + 2);
  });

  it('names the pass trigger in the engine vocabulary', () => {
    const before = state(1284, 3, [['post:1', 100], ['post:2', 200]]);
    expect(passSignals(null, before).reasons).toEqual(['first layout pass']);
    expect(passSignals(before, state(1024, 3, [['post:1', 100], ['post:2', 200]])).reasons[0]).toBe('window resize');
    expect(passSignals(before, state(1284, 2, [['post:1', 100], ['post:2', 200]])).reasons[0]).toBe('column count change');
    expect(passSignals(before, state(1284, 3, [['post:1', 100], ['post:2', 200], ['post:3', 90]])))
      .toMatchObject({ reasons: ['new cards injected'], added: 1, removed: 0 });
    expect(passSignals(before, state(1284, 3, [['post:1', 100], ['post:2', 260]])))
      .toMatchObject({ reasons: ['measured item height changed'], heightChanged: true });
    expect(passSignals(before, state(1284, 3, [['post:1', 100], ['post:2', 200]])).reasons).toEqual(['viewport scroll']);
  });

  it('reports only moved existing items, largest move first', () => {
    const previous = new Map([
      ['post:1', { column: 0, y: 0 }],
      ['post:2', { column: 1, y: 0 }],
      ['post:3', { column: 0, y: 400 }],
    ]);
    const next = new Map([
      ['post:1', { column: 0, y: 0 }],
      ['post:2', { column: 1, y: 40 }],
      ['post:3', { column: 1, y: 100 }],
      ['post:4', { column: 0, y: 0 }],
    ]);
    const summary = moveSummary(previous, next);
    expect(summary.count).toBe(2);
    expect(summary.moved.map((item) => item.key)).toEqual(['post:3', 'post:2']);
    expect(summary.moved[0]).toMatchObject({ from: { column: 0, y: 400 }, to: { column: 1, y: 100 }, dy: -300 });
  });

  it('finds holes larger than the card gap and ignores the packed ones', () => {
    const layout = {
      positions: [
        { top: 0, left: 0, width: 320 }, { top: 0, left: 332, width: 320 },
        { top: 112, left: 0, width: 320 }, { top: 400, left: 0, width: 320 },
        { top: 200, left: 332, width: 320 },
      ],
      heights: [100, 188, 100, 90, 60],
      columns: [0, 1, 0, 0, 1],
    };
    const gaps = detectGaps(layout);
    expect(gaps).toEqual([{ column: 0, top: 212, height: 188, left: 0, width: 320 }]);
  });

  it('keeps promoted cards and barrier rows apart', () => {
    const heights = new Map([['entry:list-1', 612]]);
    const placed = new Map([['entry:list-1', { column: null, y: 240, height: 612, width: 660 }]]);
    const row = { child: { textContent: 'loading' }, item: { key: 'entry:list-1' },
      post: false, postCount: 0, fullRow: true };
    expect(describePromotedCell(row, 4, heights, placed)).toEqual({
      key: 'entry:list-1', kind: 'full-row', index: 4, measuredHeight: 612, fullRow: true,
      top: 240, paintedWidth: 660,
    });
    // An ad is a card even when it has no own permalink.
    expect(describePromotedCell({ ...row, promoted: true, fullRow: false }, 4, heights, placed))
      .toMatchObject({ kind: 'promoted', fullRow: false, paintedWidth: 660 });
    expect(describePromotedCell({ child: {}, item: { key: 'post:7' }, post: true, postCount: 2 }, 0, new Map()))
      .toMatchObject({ kind: 'multi-post', measuredHeight: null, top: null });
    expect(describePromotedCell({ child: {}, item: { key: 'post:7' }, post: true, postCount: 1 }, 0, new Map()))
      .toBeNull();
  });
});

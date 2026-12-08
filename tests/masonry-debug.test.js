import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  JOURNAL_LIMIT, createMasonryDebug, describePromotedCell, detectGaps, journalPush, moveSummary, passSignals,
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

  it('does not report the space a full-width band levels off as a hole', () => {
    const layout = {
      positions: [
        { top: 0, left: 0, width: 320 }, { top: 0, left: 332, width: 320 },
        { top: 262, left: 0, width: 652 },
        { top: 314, left: 0, width: 320 }, { top: 314, left: 332, width: 320 },
      ],
      heights: [100, 250, 40, 90, 60],
      columns: [0, 1, undefined, 0, 1],
    };
    expect(detectGaps(layout, 24, 652)).toEqual([]);
    const holed = { ...layout, positions: layout.positions.map((p, i) =>
      i === 4 ? { ...p, top: 600 } : p) };
    expect(detectGaps(holed, 24, 652)).toEqual([
      { column: 1, top: 302, height: 298, left: 332, width: 320 }]);
    // A height-0 band levels nothing, so it does not reset baselines: a
    // hole after it measures from the column's own bottom (100), not the
    // band's top (262).
    const zeroBand = {
      positions: [
        { top: 0, left: 0, width: 320 }, { top: 0, left: 332, width: 320 },
        { top: 262, left: 0, width: 652 },
        { top: 400, left: 0, width: 320 },
      ],
      heights: [100, 250, 0, 90],
      columns: [0, 1, undefined, 0],
    };
    expect(detectGaps(zeroBand, 24, 652)).toEqual([
      { column: 0, top: 100, height: 300, left: 0, width: 320 }]);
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

  it('persists across a toggle off and on, and reports the real measured count', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url:'http://localhost/', pretendToBeVisual:true });
    const keys = ['document', 'window', 'localStorage', 'location', 'Element', 'HTMLElement',
      'requestAnimationFrame', 'cancelAnimationFrame'];
    const saved = new Map(keys.map((k) => [k, globalThis[k]]));
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.localStorage = dom.window.localStorage;
    globalThis.location = dom.window.location;
    globalThis.Element = dom.window.Element;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.requestAnimationFrame = dom.window.requestAnimationFrame;
    globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame;
    let probe;
    try {
      const container = dom.window.document.createElement('main');
      dom.window.document.body.appendChild(container);
      const snapshot = (items, measuredCount, cleared = 3) => ({
        container, cells: [], items,
        layout: { positions:items.map((_, i) => ({ top:i * 112, left:i ? 332 : 0, width:320 })),
          heights:items.map(() => 100), columns:items.map((_, i) => i ? 1 : 0), cleared },
        width:652, columns:2, cardWidth:320, measuredCount,
      });
      probe = createMasonryDebug();
      expect(globalThis.__xpsLayoutDebug).toBe(probe);
      probe.setEnabled(true);
      probe.endPass(0, snapshot([{ key:'post:1' }], 1));
      // Toggling off must flush the pending (250ms-debounced) journal write.
      probe.setEnabled(false);
      const afterOff = JSON.parse(dom.window.localStorage.getItem('xpsMasonryJournal') ?? '[]');
      expect(afterOff).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 320));
      probe.setEnabled(true);
      probe.endPass(0, snapshot([{ key:'post:1' }, { key:'post:2' }], 1, 7));
      // columnsCleared is the delta of the layout's cumulative counter (7-3).
      expect(probe.journal().at(-1)).toMatchObject({ itemCount:2, measuredCount:1, columnsCleared:4 });
      await new Promise((resolve) => setTimeout(resolve, 320));
      const persisted = JSON.parse(dom.window.localStorage.getItem('xpsMasonryJournal') ?? '[]');
      expect(persisted.length).toBeGreaterThanOrEqual(2);
      expect(persisted.at(-1)).toMatchObject({ itemCount:2, measuredCount:1, columnsCleared:4 });
    } finally {
      probe?.setEnabled(false);
      delete globalThis.__xpsLayoutDebug;
      for (const [k, v] of saved) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
      dom.window.close();
    }
  });
});

// @ts-check
/* global unsafeWindow */
/**
 * Observation-only probe for the masonry engine.
 *
 * Nothing here feeds back into placement: the journal records what a pass
 * produced, and the overlay only reads geometry. Every entry point returns
 * before touching the DOM or storage while the probe is off, so layout
 * behaviour and painting are unchanged unless `?debug=layout` (or Alt+Shift+L)
 * turns it on.
 */

export const JOURNAL_KEY = 'xpsMasonryJournal';
export const DEBUG_KEY = 'xpsMasonryDebug';
export const JOURNAL_LIMIT = 200;
// A vertical hole larger than one card gap is worth seeing.
export const GAP_THRESHOLD = 24;
// Two passes closer together than this are one thrash burst.
export const THRASH_WINDOW_MS = 250;
// More existing items moved than this by a single pass is "many".
export const THRASH_MOVED_ITEMS = 5;

const OVERLAY_ID = 'xps-layout-probe';
const MAX_MOVED = 8;
const MAX_GAPS = 12;
const MAX_LABELS = 120;

/**
 * @typedef {{ key: string, kind: string, index: number, measuredHeight: number | null,
 *   fullRow: boolean, top: number | null, paintedWidth: number | null }} PromotedItem
 * @typedef {{ column: number | null, top: number, height: number, left: number, width: number }} GapInfo
 * @typedef {{ key: string, from: { column: number | null, y: number }, to: { column: number | null, y: number }, dy: number }} MovedItem
 * @typedef {{
 *   pass: number, at: number, iso: string, reason: string, also: string[], ms: number,
 *   columns: number, width: number, itemCount: number, measuredCount: number,
 *   added: number, removed: number, movedCount: number, moved: MovedItem[],
 *   placed: number, columnsCleared: number,
 *   heightChanges: { count: number, items: Array<{ key: string, from: number, to: number }> },
 *   promoted: PromotedItem[], gaps: GapInfo[],
 *   thrash: { gapMs: number | null, burst: number, manyMoved: boolean },
 * }} JournalEntry
 * @typedef {{ column: number | null, y: number, height: number, width: number }} Placed
 * @typedef {{
 *   width: number, columns: number, keys: string[], heights: Map<string, number>,
 * }} PassState
 * @typedef {{
 *   container: Element,
 *   cells: Array<{ child: Element, item?: { key: string | symbol } | null,
 *     post?: boolean, postCount?: number, fullRow?: boolean }>,
 *   items: Array<{ key: string | symbol }>,
 *   layout: { positions: Array<{ top: number, left: number, width: number }>,
 *     heights: number[], columns?: Array<number | undefined>, cleared?: number },
 *   width: number, columns: number, cardWidth: number, measuredCount?: number,
 * }} PassSnapshot
 */

/** @param {string | symbol} key */
export function keyLabel(key) {
  if (typeof key === 'symbol') return `sym:${key.description ?? String(key)}`.slice(0, 48);
  return String(key).slice(0, 48);
}

/**
 * Append one entry and keep the newest `limit` entries.
 * @param {JournalEntry[]} list
 * @param {JournalEntry} entry
 * @param {number} [limit]
 */
export function journalPush(list, entry, limit = JOURNAL_LIMIT) {
  list.push(entry);
  if (list.length > limit) list.splice(0, list.length - limit);
  return list;
}

/**
 * Name what changed between two passes, in the engine's own vocabulary.
 * @param {PassState | null} previous
 * @param {PassState} next
 * @returns {{ reasons: string[], added: number, removed: number, heightChanged: boolean }}
 */
export function passSignals(previous, next) {
  if (!previous) return { reasons: ['first layout pass'], added: next.keys.length, removed: 0, heightChanged: false };
  const before = new Set(previous.keys), after = new Set(next.keys);
  let added = 0, removed = 0;
  for (const key of after) if (!before.has(key)) added++;
  for (const key of before) if (!after.has(key)) removed++;
  let heightChanged = false;
  for (const [key, height] of next.heights) {
    if (previous.heights.has(key) && previous.heights.get(key) !== height) { heightChanged = true; break; }
  }
  const reasons = [];
  if (next.width !== previous.width) reasons.push('window resize');
  if (next.columns !== previous.columns) reasons.push('column count change');
  if (added || removed) reasons.push(added ? 'new cards injected' : 'cards removed');
  if (heightChanged) reasons.push('measured item height changed');
  if (!reasons.length) reasons.push('viewport scroll');
  return { reasons, added, removed, heightChanged };
}

/**
 * Every existing item whose column or y changed, largest move first.
 * New keys are not moves; a removed key is reported by `passSignals`.
 * @param {Map<string, Placed>} previous
 * @param {Map<string, Placed>} next
 * @param {number} [limit]
 */
export function moveSummary(previous, next, limit = MAX_MOVED) {
  /** @type {MovedItem[]} */
  const moved = [];
  for (const [key, after] of next) {
    const before = previous.get(key);
    if (!before) continue;
    const dy = Math.round(after.y - before.y);
    if (!dy && before.column === after.column) continue;
    moved.push({ key, from: { column: before.column, y: before.y }, to: { column: after.column, y: after.y }, dy });
  }
  const count = moved.length;
  moved.sort((a, b) => Math.abs(b.dy) - Math.abs(a.dy));
  return { count, moved: moved.slice(0, limit) };
}

/**
 * Vertical holes inside a column, plus holes above a column's first item.
 * A hole is the space between one item's bottom and the next item's top;
 * the normal 12px masonry gap is below the threshold. A full-width band
 * levels every column to its bottom edge by design, so it resets every
 * column's baseline: the space above or below it is the band, not a hole.
 * @param {{ positions: Array<{ top: number, left: number, width: number }>,
 *   heights: number[], columns?: Array<number | undefined> }} layout
 * @param {number} [threshold]
 * @param {number} [containerWidth] feed width; inferred from the widest
 *   right edge when omitted (a single column then has no bands)
 * @returns {GapInfo[]}
 */
export function detectGaps(layout, threshold = GAP_THRESHOLD, containerWidth) {
  const feedWidth = containerWidth ??
    layout.positions.reduce((right, p) => Math.max(right, p.left + p.width), 0);
  const multiColumn = layout.positions.some((p) => p.left > 0 && p.width < feedWidth);
  /** @type {Map<number, number>} */
  const bottoms = new Map();
  let resetBottom = 0;
  /** @type {GapInfo[]} */
  const gaps = [];
  layout.positions.forEach((position, index) => {
    const height = layout.heights[index] ?? 0;
    if (multiColumn && position.left === 0 && position.width >= feedWidth) {
      // A height-0 band levels nothing in the layout (see masonryPositions),
      // so it must not reset baselines here either; skip it like an
      // invisible row and let later holes measure from their own column.
      if (height > 0) {
        resetBottom = position.top + height;
        for (const left of bottoms.keys()) bottoms.set(left, resetBottom);
      }
      return;
    }
    const bottom = bottoms.get(position.left) ?? resetBottom;
    const hole = position.top - bottom;
    if (hole > threshold) {
      const column = layout.columns?.[index];
      gaps.push({ column: typeof column === 'number' ? column : null,
        top: Math.round(bottom), height: Math.round(hole),
        left: Math.round(position.left), width: Math.round(position.width) });
    }
    bottoms.set(position.left, Math.max(bottom, position.top + height));
  });
  gaps.sort((a, b) => b.height - a.height);
  return gaps.slice(0, MAX_GAPS);
}

/**
 * Record how the engine classified a card it could not simply treat as a post:
 * a promoted card (its own markers), a full-width row (loading/cursor), a cell
 * holding several posts, or a duplicate the matcher refused to identify.
 * @param {{ child: Element, item?: { key: string | symbol } | null,
 *   post?: boolean, postCount?: number, fullRow?: boolean, promoted?: boolean }} cell
 * @param {number} index
 * @param {Map<string, number>} heights
 * @param {Map<string, Placed>} [placed]
 * @returns {PromotedItem | null}
 */
export function describePromotedCell(cell, index, heights, placed = new Map()) {
  const postCount = cell.postCount ?? 0;
  const key = cell.item ? keyLabel(cell.item.key) : '';
  const promoted = cell.promoted === true;
  const kind = promoted ? 'promoted' : !cell.post ? 'full-row' : postCount > 1 ? 'multi-post' :
    !cell.item ? 'unidentified' : '';
  if (!kind) return null;
  const spot = placed.get(key);
  return { key: key || `cell:${index}`, kind, index,
    measuredHeight: heights.get(key) ?? null, fullRow: !!cell.fullRow,
    top: spot ? spot.y : null, paintedWidth: spot ? spot.width : null };
}

function readFlag() {
  try { return localStorage.getItem(DEBUG_KEY) === '1'; } catch { return false; }
}

function wantsDebug() {
  try { return /[?&]debug=layout(?:&|$)/.test(location.search); } catch { return false; }
}

function readJournal() {
  try {
    const raw = localStorage.getItem(JOURNAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(-JOURNAL_LIMIT) : [];
  } catch { return /** @type {JournalEntry[]} */ ([]); }
}

function nowMs() {
  return typeof performance === 'object' && performance ? performance.now() : Date.now();
}

/** @param {PassSnapshot} snapshot */
function passState(snapshot) {
  /** @type {Map<string, Placed>} */
  const placed = new Map();
  /** @type {Map<string, number>} */
  const heights = new Map();
  const keys = [];
  snapshot.items.forEach((item, index) => {
    const key = keyLabel(item.key);
    keys.push(key);
    heights.set(key, snapshot.layout.heights[index] ?? 0);
    const position = snapshot.layout.positions[index];
    if (!position) return;
    const column = snapshot.layout.columns?.[index];
    placed.set(key, { column: typeof column === 'number' ? column : null,
      y: Math.round(position.top), height: snapshot.layout.heights[index] ?? 0,
      width: Math.round(position.width) });
  });
  return { state: { width: snapshot.width, columns: snapshot.columns, keys, heights }, placed };
}

export function createMasonryDebug() {
  let on = wantsDebug() || readFlag();
  /** @type {JournalEntry[]} */ let entries = on ? readJournal() : [];
  let loaded = on;
  /** @type {Map<string, Placed>} */ let placed = new Map();
  /** @type {PassState | null} */ let previous = null;
  let passes = 0, lastPassAt = 0, burst = 0, clearedTotal = 0;
  /** @type {PassSnapshot | null} */ let last = null;
  /** @type {JournalEntry | null} */ let lastEntry = null;
  /** @type {HTMLElement | null} */ let host = null;
  /** @type {ShadowRoot | null} */ let root = null;
  let frame = 0, writeTimer = 0;

  function load() {
    if (loaded) return;
    loaded = true;
    entries = readJournal();
  }

  function flush() {
    // Always clear the pending timer first: returning on !on with a stale
    // non-zero writeTimer would wedge persist() for the rest of the page.
    writeTimer = 0;
    if (!on) return;
    try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(entries)); } catch { /* quota or private mode */ }
  }

  function persist() {
    if (writeTimer) return;
    writeTimer = window.setTimeout(flush, 250);
  }

  function clear() {
    entries = [];
    loaded = true;
    try { localStorage.removeItem(JOURNAL_KEY); } catch { /* ignore */ }
  }

  function label(styles, text) {
    const node = document.createElement('div');
    node.style.cssText = styles;
    if (text) node.textContent = text;
    return node;
  }

  function ensureOverlay() {
    if (host?.isConnected) return;
    const existing = document.getElementById(OVERLAY_ID);
    host = existing instanceof HTMLElement ? existing : document.createElement('div');
    if (!existing) {
      host.id = OVERLAY_ID;
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;contain:layout style;';
      // The shadow tree keeps overlay writes out of the feed's MutationObservers.
      (document.body || document.documentElement).appendChild(host);
    }
    root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    window.addEventListener('scroll', scheduleDraw, { passive: true, capture: true });
    window.addEventListener('resize', scheduleDraw);
  }

  function teardown() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('scroll', scheduleDraw, { capture: true });
    window.removeEventListener('resize', scheduleDraw);
    host?.remove();
    host = null;
    root = null;
  }

  function scheduleDraw() {
    if (!on || !root || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function draw() {
    if (!on || !root || !last || !lastEntry) return;
    try {
      const snapshot = last, entry = lastEntry;
      const { container, cells, items, layout, width, columns, cardWidth } = snapshot;
      if (!container.isConnected) { root.replaceChildren(); return; }
      const box = container.getBoundingClientRect();
      /** @type {HTMLElement[]} */
      const nodes = [];
      const line = (left, top, size, styles) => nodes.push(label(
        `position:fixed;left:${left}px;top:${top}px;${size};${styles}`));
      const visible = (top, height) => top + height > 0 && top < window.innerHeight;

      // Column boundaries (and the feed's own edges).
      const columnWidth = cardWidth + 12;
      for (let index = 0; index <= columns; index++) {
        const x = box.left + index * columnWidth;
        if (index) line(x - 6, Math.max(0, box.top), 'height:100vh', 'border-left:1px dashed rgba(0,190,255,0.45)');
      }
      line(box.left, Math.max(0, box.top), `width:${Math.max(0, Math.min(width, window.innerWidth - box.left))}px;height:1px`,
        'background:rgba(0,190,255,0.6)');

      /** @type {Map<string, Element>} */
      const childByKey = new Map();
      for (const cell of cells) if (cell.item) childByKey.set(keyLabel(cell.item.key), cell.child);
      /** @type {Map<string, PromotedItem>} */
      const promotedByKey = new Map(entry.promoted.map((item) => [item.key, item]));
      let drawn = 0;

      items.forEach((item, index) => {
        const position = layout.positions[index];
        if (!position || drawn >= MAX_LABELS) return;
        const key = keyLabel(item.key);
        const height = layout.heights[index] ?? 0;
        const child = childByKey.get(key);
        // Pre-check with layout geometry first: most items are offscreen,
        // and reading their rects would force layout for boxes never drawn.
        if (!visible(box.top + position.top, height)) return;
        const rect = child?.getBoundingClientRect();
        const top = rect && rect.height ? rect.top : box.top + position.top;
        const boxHeight = rect && rect.height ? rect.height : height;
        if (!visible(top, boxHeight)) return;
        drawn++;
        const promoted = promotedByKey.get(key);
        const colour = promoted ? 'rgba(255,0,200,0.95)' : child ? 'rgba(0,230,255,0.8)' : 'rgba(255,200,0,0.85)';
        line(Math.round(rect?.left ?? box.left + position.left), Math.round(top),
          `width:${Math.round(boxHeight ? (rect?.width ?? position.width) : position.width)}px;height:${Math.round(boxHeight)}px`,
          `border:1px solid ${colour};box-sizing:border-box`);
        if (rect) nodes.push(label(
          `position:fixed;left:${Math.round(rect.left) + 3}px;top:${Math.round(rect.top) + 2}px;` +
          'font:10px/1.2 ui-monospace,monospace;padding:1px 3px;border-radius:2px;' +
          `background:rgba(0,0,0,0.75);color:${colour};white-space:nowrap`,
          `${promoted ? 'PROMOTED ' : ''}${key} c${layout.columns?.[index] ?? '?'} h${Math.round(height)}`));
      });

      // Promoted cells the engine has no layout slot for still get a box.
      for (const promoted of entry.promoted) {
        if (childByKey.has(promoted.key)) continue;
        const cell = cells[promoted.index];
        const rect = cell?.child.getBoundingClientRect();
        if (!rect || !visible(rect.top, rect.height)) continue;
        line(Math.round(rect.left), Math.round(rect.top), `width:${Math.round(rect.width)}px;height:${Math.round(rect.height)}px`,
          'border:2px dashed rgba(255,0,200,0.95);box-sizing:border-box');
        nodes.push(label(
          `position:fixed;left:${Math.round(rect.left) + 3}px;top:${Math.round(rect.top) + 2}px;` +
          'font:10px/1.2 ui-monospace,monospace;padding:1px 3px;background:rgba(0,0,0,0.75);color:rgba(255,0,200,0.95)',
          `${promoted.key} ${promoted.kind} h=${promoted.measuredHeight ?? 'none'}`));
      }

      // Holes in a column, in the feed's own coordinate space.
      for (const gap of entry.gaps) {
        const top = box.top + gap.top;
        if (!visible(top, gap.height)) continue;
        line(Math.round(box.left + gap.left), Math.round(top), `width:${gap.width}px;height:${gap.height}px`,
          'background:rgba(255,0,70,0.16);border:1px dashed rgba(255,0,70,0.85);box-sizing:border-box');
        nodes.push(label(
          `position:fixed;left:${Math.round(box.left + gap.left) + 3}px;top:${Math.round(top) + 2}px;` +
          'font:10px/1.2 ui-monospace,monospace;padding:1px 3px;background:rgba(0,0,0,0.75);color:rgba(255,90,130,1)',
          `GAP ${gap.height}px`));
      }

      // Journal head, newest first.
      const hud = label(
        'position:fixed;left:10px;bottom:10px;max-width:min(460px,calc(100vw - 20px));max-height:40vh;overflow:auto;' +
        'font:10px/1.35 ui-monospace,monospace;padding:6px 8px;border-radius:6px;' +
        'background:rgba(0,0,0,0.82);color:#cfe9ff;white-space:pre-wrap;pointer-events:none',
        ['layout probe — Alt+Shift+L toggles · ' + `pass #${entry.pass}`,
          ...entries.slice(-6).reverse().map((item) =>
            `#${item.pass} ${item.reason} ${item.ms.toFixed(1)}ms c${item.columns} placed=${item.placed ?? 0}` +
          ` cleared=${item.columnsCleared ?? 0} dh=${item.heightChanges?.count ?? 0} moved=${item.movedCount}` +
            (item.thrash.manyMoved ? ' THRASH' : '') + (item.thrash.gapMs !== null && item.thrash.gapMs <= THRASH_WINDOW_MS ? ` burst=${item.thrash.burst}` : '')),
        ].join('\n'));
      nodes.push(hud);
      root.replaceChildren(...nodes);
    } catch { /* overlay only */ }
  }

  function setEnabled(value) {
    // Flush while still on, so toggling off persists the pending journal
    // instead of dropping it (and never leaves a stale writeTimer behind).
    if (!value) flush();
    on = value;
    if (on) load();
    try { localStorage.setItem(DEBUG_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    if (!on) { teardown(); return; }
    ensureOverlay();
    scheduleDraw();
  }

  function onKey(event) {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (String(event.key).toLowerCase() !== 'l') return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return;
    event.preventDefault();
    event.stopPropagation();
    setEnabled(!on);
  }

  document.addEventListener('keydown', onKey, true);
  window.addEventListener('pagehide', () => { if (on) flush(); });

  if (on) ensureOverlay();

  /** @type {{
   *   on: () => boolean,
   *   beginPass: () => number,
   *   endPass: (started: number, snapshot: PassSnapshot) => void,
   *   journal: () => JournalEntry[],
   *   journalJson: () => string,
   *   clear: () => void,
   *   setEnabled: (value: boolean) => void,
   * }} */
  const probe = {
    on: () => on,
    beginPass() { return on ? nowMs() : 0; },
    endPass(started, snapshot) {
      if (!on) return;
      // Instrumentation must never break a layout pass.
      try {
          last = snapshot;
        const { state, placed: nextPlaced } = passState(snapshot);
        const signals = passSignals(previous, state);
        const moves = moveSummary(placed, nextPlaced);
        const heights = state.heights;
        /** @type {PromotedItem[]} */
        const promoted = [];
        snapshot.cells.forEach((cell, index) => {
          const item = describePromotedCell(cell, index, heights, nextPlaced);
          if (item && promoted.length < 8) promoted.push(item);
        });
        /** @type {Array<{ key: string, from: number, to: number }>} */
        const heightChanges = [];
        for (const [key, height] of heights) {
          const before = previous?.heights.get(key);
          if (before !== undefined && Math.abs(before - height) > 2) heightChanges.push({ key, from: before, to: height });
        }
        const gapMs = lastPassAt ? Math.round(Date.now() - lastPassAt) : null;
        burst = gapMs !== null && gapMs <= THRASH_WINDOW_MS ? burst + 1 : 1;
        lastPassAt = Date.now();
        const clearedNow = snapshot.layout.cleared ?? 0;
        const columnsCleared = clearedNow >= clearedTotal ? clearedNow - clearedTotal : clearedNow;
        clearedTotal = clearedNow;
        passes++;
        const entry = {
          pass: passes, at: lastPassAt, iso: new Date(lastPassAt).toISOString(),
          reason: signals.reasons[0], also: signals.reasons.slice(1),
          ms: started ? Math.max(0, nowMs() - started) : 0,
          columns: snapshot.columns, width: Math.round(snapshot.width), itemCount: snapshot.items.length,
          measuredCount: snapshot.measuredCount ?? heights.size,
          added: signals.added, removed: signals.removed,
          movedCount: moves.count, moved: moves.moved,
          placed: snapshot.layout.positions.length,
          columnsCleared,
          heightChanges: { count: heightChanges.length, items: heightChanges.slice(0, 8) },
          promoted, gaps: detectGaps(snapshot.layout, GAP_THRESHOLD, snapshot.width),
          thrash: { gapMs, burst, manyMoved: moves.count > THRASH_MOVED_ITEMS },
        };
        lastEntry = entry;
        journalPush(entries, entry);
        persist();
        previous = state;
        placed = nextPlaced;
        scheduleDraw();
      } catch { /* probe only */ }
    },
    journal: () => entries,
    journalJson: () => JSON.stringify(entries, null, 2),
    clear,
    setEnabled,
  };

  // Useful from the devtools console without leaving the page. The probe
  // runs in the userscript sandbox, whose globalThis is not the page window
  // the console evaluates in, so expose it on unsafeWindow (page world).
  try {
    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : globalThis;
    Object.defineProperty(page, '__xpsLayoutDebug', { value: probe, configurable: true });
  } catch { /* frozen page global */ }

  return probe;
}

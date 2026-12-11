// Shortest-column placement and instance-scroller integration adapted from
// X.com Masonry View 1.7.7. See THIRD_PARTY_NOTICES.md (MIT).
/* global unsafeWindow, exportFunction, cloneInto */
import css from './masonry.css';
import { createMasonryDebug } from './masonry-debug.js';

const POST = 'article[role="article"], [data-testid="tweet"]';
const LIMIT = 120;
const REJECT_COOLDOWN_MS = 3000;
const MAX_COLUMNS_KEY = 'xpsMasonryMaxColumns';
export const MASONRY_COLUMN_LIMITS = [1, 2, 3, 4, 5, 6];

function parseColumnLimit(value) {
  return MASONRY_COLUMN_LIMITS.find((limit) => value === limit || value === String(limit)) ?? null;
}

/** @param {number} width @param {number | null} [maximum] */
export function masonryColumnCount(width, maximum = null) {
  const auto = Math.max(1, Math.floor((width + 12) / 332));
  return maximum === null ? auto : Math.min(auto, maximum);
}

function masonryCardWidth(width, columns, gap = 12) {
  return (width - gap * (columns - 1)) / columns;
}

export function outerPosts(root, limit) {
  /** @type {Element[]} */
  const posts = [];
  for (const post of root.querySelectorAll(POST)) {
    const owner = post.parentElement?.closest(POST);
    if (!owner || !root.contains(owner)) {
      posts.push(post);
      if (limit && posts.length >= limit) break;
    }
  }
  return posts;
}

// X marks an ad with its own label or wrapper, not by removing the article.
// A promoted post is still a card: it belongs in a column, never in a barrier.
const PROMOTED_WRAPPER = '[data-testid="placementTracking"], [data-promoted], [data-ad], ' +
  '[data-promoted-post], [aria-label*="promoted" i], [aria-label*="sponsored" i]';
const PROMOTED_LABEL = /^(?:promoted|sponsored|ad|广告|推广|赞助)(?:\s+by\b.*)?$/i;

/** @param {Element} cell */
export function isPromotedCell(cell) {
  if (!cell || typeof cell.querySelector !== 'function') return false;
  if (typeof cell.matches === 'function' && cell.matches(PROMOTED_WRAPPER)) return true;
  if (cell.querySelector(PROMOTED_WRAPPER)) return true;
  // The label sits in the social-context row. Test each span's own text so a
  // post that merely writes the word "promoted" is not treated as an ad.
  for (const label of cell.querySelectorAll('[data-testid="socialContext"], [data-testid="User-Name"]')) {
    for (const span of label.querySelectorAll('span')) {
      let text = '';
      for (const node of span.childNodes ?? []) if (node.nodeType === 3) text += node.nodeValue;
      text = text.trim();
      if (text && text.length <= 40 && PROMOTED_LABEL.test(text)) return true;
    }
  }
  return false;
}

// A quoting post embeds the quoted post (a nested article, an embedded-tweet
// container, or a role="link" quote card). Return the quoted post's status id
// when this post quotes a different one, so the layout can keep the pair
// together as one unit instead of packing them into distant columns. The
// injected own-only permalink resolves a nested article's own link when it
// can; embedded containers are read by their status links directly, because
// the own-only permalink deliberately excludes them. Cached per post element
// and keyed by the post's own id, so a recycled node carrying a different
// post is rescanned.
const QUOTE_ROOTS = 'article, [data-testid="embeddedTweet"], [data-testid="testCondensedMedia"], div[role="link"]';
/** @type {WeakMap<Element, {ownId: string, quotedId: string | null}>} */
const quoteCache = new WeakMap();

/** @param {Element} post @param {string} ownId @param {(el: Element) => string | null} [permalink] */
export function quotedStatusId(post, ownId, permalink) {
  if (!post || typeof post.querySelectorAll !== 'function' || !ownId) return null;
  const known = quoteCache.get(post);
  if (known && known.ownId === ownId) return known.quotedId;
  let quotedId = null;
  for (const root of post.querySelectorAll(QUOTE_ROOTS)) {
    if (root === post) continue;
    // A bare role="link" div is a quote card only when it carries the quoted
    // post's own author/text; media and external-link cards do not.
    if (root.matches('div[role="link"]') &&
        !root.querySelector('[data-testid="User-Name"], [data-testid="tweetText"]')) continue;
    let id = null;
    try {
      const url = permalink?.(root);
      id = url && /\/status\/(\d+)/.exec(url)?.[1];
    } catch { id = null; }
    if (!id || id === ownId) {
      for (const link of root.querySelectorAll('a[href*="/status/"]')) {
        const found = /\/status\/(\d+)/.exec(link.getAttribute('href') ?? '')?.[1];
        if (found && found !== ownId) { id = found; break; }
      }
    }
    if (id && id !== ownId) { quotedId = id; break; }
  }
  quoteCache.set(post, { ownId, quotedId });
  return quotedId;
}

// A reply embeds no parent card in the feed, but it names its parent: a
// "Replying to @handle" link in the card, and bridge entries may carry the
// parent status id / conversation id directly (see masonryEntry). Either
// signal links a reply to its parent so the layout keeps the pair together
// instead of packing the reply into a distant column. Both helpers cache per
// post element, keyed by the post's own id, like quotedStatusId above.
const RESERVED_HANDLES = new Set(['i', 'home', 'explore', 'status', 'notifications', 'messages',
  'settings', 'search', 'compose', 'bookmarks', 'premium', 'grok', 'intent', 'share', 'login',
  'signup', 'about', 'help', 'tos', 'privacy']);
const handleOf = (href) => {
  const match = /^\/([A-Za-z0-9_]+)\/?$/.exec(href ?? '');
  return match && !RESERVED_HANDLES.has(match[1].toLowerCase()) ? match[1].toLowerCase() : null;
};
/** @type {WeakMap<Element, {ownId: string, handle: string | null}>} */
const authorCache = new WeakMap();

/** @param {Element} post @param {string} ownId */
export function postAuthorHandle(post, ownId) {
  if (!post || typeof post.querySelectorAll !== 'function' || !ownId) return null;
  const known = authorCache.get(post);
  if (known && known.ownId === ownId) return known.handle;
  let handle = null;
  const first = post.querySelector('[data-testid="User-Name"] a[href^="/"]');
  if (first) handle = handleOf(first.getAttribute('href'));
  if (!handle) {
    for (const link of post.querySelectorAll('[data-testid="User-Name"] a[href^="/"]')) {
      handle = handleOf(link.getAttribute('href'));
      if (handle) break;
    }
  }
  authorCache.set(post, { ownId, handle });
  return handle;
}

const REPLY_CONTEXT = /replying to|respondiendo a|em resposta a|en réponse à|antwort an|正在回复|回复给|回覆/i;
/** @type {WeakMap<Element, {ownId: string, handle: string | null}>} */
const replyCache = new WeakMap();

/** @param {Element} post @param {string} ownId */
export function replyParentHandle(post, ownId) {
  if (!post || typeof post.querySelectorAll !== 'function' || !ownId) return null;
  const known = replyCache.get(post);
  if (known && known.ownId === ownId) return known.handle;
  let handle = null;
  /** @type {Map<Element | null, string>} */
  const contextByParent = new Map();
  for (const link of post.querySelectorAll('a[href^="/"]')) {
    if (link.closest?.('[data-testid="User-Name"]')) continue;
    const candidate = handleOf(link.getAttribute('href'));
    if (!candidate) continue;
    const parent = link.parentElement;
    if (!contextByParent.has(parent)) {
      contextByParent.set(parent, (parent?.textContent ?? '').toLowerCase());
    }
    const context = contextByParent.get(parent) ?? '';
    if (context.includes('@' + candidate) && REPLY_CONTEXT.test(context)) { handle = candidate; break; }
  }
  replyCache.set(post, { ownId, handle });
  return handle;
}

// Timeline threads carry their segment shape on the entry in the cell's
// React props: conversationPosition {isStart, isEnd, position}. A reply
// segment (parent first, replies after, leaf last) is contiguous in list
// order, so consecutive segment members pack as one unit — the same
// grouping as quotes, driven by segment adjacency instead of a parent id
// (the props dump from a live timeline shows no parent id, only the
// segment flags). Cached per post element, keyed by the post's own id.
/** @type {WeakMap<Element, {ownId: string, anchor: Element, props: unknown, thread: {start: boolean, end: boolean} | null}>} */
const threadCache = new WeakMap();
const reactPropsOf = (/** @type {Element} */ node) => {
  try {
    const key = Object.keys(node).find((name) => name.startsWith('__reactProps'));
    return key ? node[key] : undefined;
  } catch { return undefined; }
};

/** @param {Element} post @param {string} ownId */
export function conversationThread(post, ownId) {
  if (!post || typeof post.querySelectorAll !== 'function' || !ownId) return null;
  const known = threadCache.get(post);
  // Segment flags change when a reply arrives (the parent stops being the
  // end), and React replaces the props object on re-render, so a cached
  // entry is only valid while the anchor's props object is unchanged.
  if (known && known.ownId === ownId && reactPropsOf(known.anchor) === known.props) return known.thread;
  /** @param {unknown} value @param {number} depth @param {Set<object>} seen */
  const findThread = (value, depth, seen) => {
    if (!value || typeof value !== 'object' || depth > 7 || seen.has(value)) return null;
    seen.add(value);
    const candidate = /** @type {{conversationPosition?: unknown}} */ (value).conversationPosition;
    if (candidate && typeof candidate === 'object' &&
        ('isStart' in candidate || 'isEnd' in candidate || 'position' in candidate)) {
      return /** @type {{isStart?: unknown, isEnd?: unknown}} */ (candidate);
    }
    if (Array.isArray(value)) {
      for (const child of value) {
        const hit = findThread(child, depth + 1, seen);
        if (hit) return hit;
      }
      return null;
    }
    for (const key of ['children', 'props', 'entry', 'content']) {
      const hit = findThread(/** @type {Record<string, unknown>} */ (value)[key], depth + 1, seen);
      if (hit) return hit;
    }
    return null;
  };
  let thread = null;
  /** @type {Element | null} */
  let node = post;
  /** @type {Element} */
  let anchor = post;
  let anchorProps;
  for (let depth = 0; node && depth < 4 && !thread; node = node.parentElement, depth++) {
    const props = reactPropsOf(node);
    if (props === undefined) continue;
    const found = findThread(props, 0, new Set());
    if (found) {
      thread = { start: found.isStart === true, end: found.isEnd === true };
      anchor = node; anchorProps = props;
    }
  }
  if (!thread) { anchor = post; anchorProps = reactPropsOf(post); }
  threadCache.set(post, { ownId, anchor, props: anchorProps, thread });
  return thread;
}

// X renders the inline "Who to follow" module as a run of timeline cells: a
// labelled heading, the suggested-account rows, then a "Show more" footer. The
// sidebar copy is already hidden with the sidebar column, so only the module
// inside the primary column is removed. A `data-testid` on the module is the
// primary signal; the heading/aria label is the fallback for builds that carry
// none. No marker in this list is confirmed against live DOM yet, so both paths
// stay.
const SUGGEST_MARKER = '[data-testid="whoToFollow"], [data-testid="suggestedUsers"]';
const SUGGEST_HEADING = '[role="heading"], h1, h2, h3, h4, h5, h6';
// The module's heading and footer, from X's own UI strings (each language's
// own wording, not a translation of this comment).
const SUGGEST_LABEL = /^(?:who to follow|people to follow|suggested (?:accounts|for you)|推荐关注|关注推荐|你可能认识的人|a qui[eé]n seguir|personas a seguir|cuentas sugeridas|sugerencias para ti|quem seguir|pessoas para seguir|contas sugeridas|qui suivre|suggestions pour vous|wem folgen|vorgeschlagene konten)$/i;
const SUGGEST_ACTION = /^(?:show more|show \d+ more|查看更多|显示更多|mostrar m[aá]s|ver m[aá]s|mostrar mais|ver mais|afficher plus|voir plus|mehr anzeigen)$/i;
// A loading row is the one post-less cell that must stay on screen, so it can
// never count as a module cell.
const SUGGEST_LOADING = '[role="progressbar"], [data-testid="loader"]';

const cellText = (node) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();
const mentionLabel = (value) => SUGGEST_LABEL.test(String(value ?? '').trim());

// A cell that holds neither a post nor text of its own: a spacer, a hairline or
// an empty placeholder. It can sit inside the module, so it must not end the
// scan, and it is never a post.
function isSuggestionInert(node) {
  if (!node || typeof node.querySelector !== 'function') return false;
  if (node.querySelector(SUGGEST_LOADING)) return false;
  if (node.querySelector('[data-testid="UserCell"]')) return false;
  return cellText(node) === '';
}

/** @param {Element} cell */
export function isSuggestionCell(cell) {
  if (!cell || typeof cell.querySelector !== 'function') return false;
  if (typeof cell.matches === 'function' && cell.matches(SUGGEST_MARKER)) return true;
  if (cell.querySelector(SUGGEST_MARKER)) return true;
  // The module sometimes carries its own accessibility label.
  for (const node of [cell, ...cell.querySelectorAll('[aria-label]')]) {
    if (mentionLabel(node.getAttribute?.('aria-label'))) return true;
  }
  for (const heading of cell.querySelectorAll(SUGGEST_HEADING)) {
    const text = cellText(heading);
    if (text.length <= 40 && mentionLabel(text)) return true;
  }
  return false;
}

/** @param {Element} node */
export function isSuggestionRow(node) {
  if (!node || typeof node.querySelector !== 'function') return false;
  if (typeof node.matches === 'function' && node.matches('[data-testid="UserCell"]')) return true;
  if (node.querySelector('[data-testid="UserCell"]')) return true;
  const text = cellText(node);
  return text.length > 0 && text.length <= 40 && SUGGEST_ACTION.test(text);
}

// The module's cells: the heading, the suggested-account/footer cells after it,
// and the inert cells between them, stopping at the first real post.
// @param {Array<{node: Element, post: boolean}>} cells
/** @returns {Set<Element>} */
export function suggestionRun(cells) {
  const hidden = new Set();
  // Classify each node once per scan: both phases (and flush) previously
  // re-ran the selector walks for the same non-post cells.
  /** @type {Map<Element, {suggestion?: boolean, row?: boolean, inert?: boolean}>} */
  const classified = new Map();
  const classify = (/** @type {Element} */ node) => {
    let entry = classified.get(node);
    if (!entry) { entry = {}; classified.set(node, entry); }
    return entry;
  };
  const suggestionOf = (/** @type {Element} */ node) => classify(node).suggestion ??= isSuggestionCell(node);
  const rowOf = (/** @type {Element} */ node) => classify(node).row ??= isSuggestionRow(node);
  const inertOf = (/** @type {Element} */ node) => {
    const entry = classify(node);
    return entry.inert ??= (!rowOf(node) && isSuggestionInert(node));
  };
  const row = (cell) => !cell.post && rowOf(cell.node);
  const inert = (cell) => !cell.post && inertOf(cell.node);
  // 1. Heading-anchored module. An inert cell is stepped over, not treated as
  // the end: stopping there hid two cells of five and left the rest under a
  // hidden heading, which looks worse than hiding nothing.
  cells.forEach((cell, i) => {
    if (cell.post || !suggestionOf(cell.node)) return;
    hidden.add(cell.node);
    for (let j = i + 1; j < cells.length; j++) {
      if (cells[j].post) break;
      if (row(cells[j])) { hidden.add(cells[j].node); continue; }
      if (inert(cells[j])) continue;
      break;
    }
  });
  // 2. Rows-only window. The bridge unmounts the cells a fast scroll leaves
  // behind, so the heading can go while its rows stay, and they came back as
  // full-width bands. A feed container exists only where posts live, so a page
  // that is all UserCells (/i/connect_people) is never scanned: the engine
  // finds no container there. Remembering skipped native keys would be less
  // safe: a recycled key would hide an unrelated post for the rest of the
  // session. A group of rows is hidden only with the inert cells inside it.
  let group = [];
  const flush = () => {
    if (group.some(row)) for (const cell of group) hidden.add(cell.node);
    group = [];
  };
  for (const cell of cells) {
    if (cell.post || suggestionOf(cell.node)) flush();
    else if (row(cell) || inert(cell)) group.push(cell);
    else flush();
  }
  flush();
  return hidden;
}

// X's inline home composer ("What's happening?") is a timeline cell of its own,
// above the first post, so in masonry view it is one more post-less full-width
// cell. Two signals separate it from a post: a composer textbox, and the inline
// Post button (`[data-testid="tweetButtonInline"]`), which only the home
// composer renders. A post never carries either, so a text-only post that ends
// in a Post button, a quoted post and a reply form inside an article are left
// alone. The compose modal lives in a dialog portal, and the left-nav Post
// button sits outside the feed container: neither is scanned here. A composer
// that holds a draft, or has focus, stays on screen.
const COMPOSE_BUTTON = '[data-testid="tweetButtonInline"]';
const COMPOSE_BOX = '[data-testid="tweetTextarea_0"], div[role="textbox"][contenteditable="true"], textarea[aria-label]';
// The composer's own accessible name, from X's UI strings. This is the fallback
// for a build that drops the testids (the compose page already lost them once),
// and it is only read for a cell that holds no post.
const COMPOSE_LABEL = /^(?:what'?s happening\??|what is happening\??|was ist los\??|¿qué está pasando\??|o que está acontecendo\??|quoi de neuf\??)$/i;
// A media attachment or a poll is a draft with no text. The attachments
// shelf only counts when it holds media, and the poll button is not a poll:
// both are present in an empty composer.
const COMPOSE_MEDIA = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="poll"]';
const COMPOSE_ATTACHMENTS = '[data-testid="attachments"]';

function isComposeWriting(node) {
  const active = node.ownerDocument?.activeElement;
  if (active && active !== node && node.contains(active)) return true;
  // An attachment or a poll is a draft even with no text to read.
  if (node.querySelector(COMPOSE_MEDIA)) return true;
  if ([...node.querySelectorAll(COMPOSE_ATTACHMENTS)].some((shelf) => shelf.querySelector('img, video'))) return true;
  return [...node.querySelectorAll(COMPOSE_BOX)].some((box) =>
    // A textarea keeps its text in `.value`, and an emoji is an `<img alt>`:
    // `textContent` alone reads both as empty.
    (typeof box.value === 'string' ? box.value.trim() : cellText(box)) !== '' || box.querySelector('img') !== null);
}

/** @param {Element} node */
export function isComposeCell(node) {
  if (!node || typeof node.querySelector !== 'function') return false;
  // A post, a quoted post or an inline reply form is never the composer.
  if (typeof node.matches === 'function' && node.matches(POST)) return false;
  if (node.querySelector(POST)) return false;
  // The reply, quote and sidebar compose surfaces open in a dialog.
  if (typeof node.closest === 'function' && node.closest('[role="dialog"]')) return false;
  if (node.querySelector('[role="dialog"]')) return false;
  if (isComposeWriting(node)) return false;
  if (node.querySelector(COMPOSE_BUTTON)) return true;
  for (const box of node.querySelectorAll(COMPOSE_BOX)) {
    if (box.getAttribute('data-testid') === 'tweetTextarea_0') return true;
    if (COMPOSE_LABEL.test(String(box.getAttribute('aria-label') ?? '').trim())) return true;
  }
  return false;
}

// The composer cells in a feed window. A separate pass keeps the module scan
// untouched.
// @param {Element[]} nodes
/** @returns {Set<Element>} */
export function composeCells(nodes) {
  const hidden = new Set();
  for (const node of nodes) if (isComposeCell(node)) hidden.add(node);
  return hidden;
}

// The inline composer is not a timeline cell: on the home feed it sits in its
// own section above the timeline list, outside the masonry container, so the
// cell scan never reaches it. Its section is the highest ancestor of its box
// that still holds no post, no tabbed navigation and not the container itself.
// X renders every media carousel as a tabless role="tablist" row — the
// composer's own toolbar holds an empty one — so a tablist that owns no tab
// must not end the climb.
/** @param {Element} root @param {Element|null} [container] @returns {Element|null} */
export function inlineComposerSection(root, container = null) {
  const box = [...root.querySelectorAll(COMPOSE_BOX)].find((node) =>
    !node.closest('article, dialog, [role="dialog"]'));
  if (!box) return null;
  let section = box;
  for (let node = box.parentElement; node; node = node.parentElement) {
    if (node.querySelector('article') || node.querySelector('[role="tablist"] [role="tab"]') ||
        (container && node.contains(container))) break;
    section = node;
    if (node === root) break;
  }
  return section;
}

// A DOM cell keeps one identity for as long as it stays the same card. X reuses
// wrappers and a permalink can arrive a round late, so an identity minted per
// round (a fresh Symbol) filed this card's measurement under a key that no
// later round could find, and the next pass re-estimated the height.
export function createCellIdentities() {
  const ids = new WeakMap();
  let minted = 0;
  return {
    /** @param {Element} node @param {string} post */
    keyFor(node, post) {
      const known = ids.get(node);
      if (known && known.post === post) return known.key;
      const key = `cell:${++minted}`;
      ids.set(node, { key, post });
      return key;
    },
    /** @param {Element} node */
    peek(node) { return ids.get(node)?.key; },
  };
}

export function masonryPositions(heights, columns, width, gap = 12, fullRows = new Set(), assigned = [], boundaries = new Set(), groups = []) {
  const bottoms = Array(columns).fill(0);
  const placed = [];
  const cardWidth = masonryCardWidth(width, columns, gap);
  /** @type {any} */
  const positions = new Array(heights.length);
  // Linked items (a post and the post it quotes, when both are loaded) pack
  // as one unit: same column, stacked in list order at the first member's
  // slot, instead of being split across distant columns.
  const groupOf = new Map(), grouped = new Set();
  for (const group of groups) {
    const members = (Array.isArray(group) ? group : []).filter((index) => !fullRows.has(index));
    if (members.length < 2) continue;
    members.forEach((index, order) => {
      groupOf.set(index, members);
      if (order > 0) grouped.add(index);
    });
  }
  heights.forEach((height, index) => {
    if (grouped.has(index)) return; // placed with the group's first member
    // A zero-height band levels nothing (see the fullRows branch below). A run
    // boundary that lands on such a band pushed the next post far down.
    if (boundaries.has(index) && height) bottoms.fill(Math.max(...bottoms));
    if (fullRows.has(index)) {
      const top = Math.max(...bottoms);
      // A band with height levels every column below it. A zero-height band
      // (e.g. X's invisible impression placeholders, present on every real
      // timeline) reserves nothing and must not level either: filling to
      // `top` here left a visible blank above the next card in every
      // shorter column. Rows after it pack at their own column bottoms;
      // the band paints nothing, so nothing can overlap it.
      if (height) bottoms.fill(top + height + gap);
      positions[index] = { top, left: 0, width };
      return;
    }
    const group = groupOf.get(index);
    const groupColumn = group?.map((member) => assigned[member])
      .find((column) => Number.isInteger(column) && column >= 0 && column < columns);
    const column = groupColumn ?? (Number.isInteger(assigned[index]) && assigned[index] >= 0 && assigned[index] < columns
      ? assigned[index] : bottoms.indexOf(Math.min(...bottoms)));
    placed[index] = column;
    positions[index] = { top: bottoms[column], left: column * (cardWidth + gap), width: cardWidth };
    if (height) bottoms[column] += height + gap;
    if (group) {
      for (const member of group) {
        if (member === index) continue;
        placed[member] = column;
        positions[member] = { top: bottoms[column], left: column * (cardWidth + gap), width: cardWidth };
        if (heights[member]) bottoms[column] += heights[member] + gap;
      }
    }
  });
  return { positions, height: Math.max(0, ...bottoms), columns: placed };
}

// Columns belong to current feed identities, never DOM nodes or virtual indexes.
// Only measurements are an LRU cache. Placement metadata is pruned to the native
// loaded list on every update, so unloaded history and detached DOM cannot grow it.
export function createMasonryLayout() {
  const placements = new Map(), measurements = new Map();
  let count = 0, currentWidth = 0, cleared = 0;
  return {
    // `cleared` is cumulative for the life of this layout: update() is
    // called from several paths (apply()'s provisional+final pair and the
    // bridge refresh), any of which may be first to see a column-count
    // change, so a per-pass reset would lose clears counted by whichever
    // ran first. The probe reports the delta between its passes instead.
    update(items, width, columns = masonryColumnCount(width)) {
      currentWidth = width;
      if (columns !== count) {
        for (const placed of placements.values()) {
          if (placed.column !== undefined) cleared++;
          placed.column = undefined;
          placed.boundary = false;
        }
        count = columns;
      }
      const wanted = new Set(items.map((item) => item.key));
      for (const key of placements.keys()) if (!wanted.has(key)) placements.delete(key);
      for (const key of measurements.keys()) if (!wanted.has(key)) measurements.delete(key);
      const fullRows = new Set(), boundaries = new Set();
      const heights = items.map((item, i) => {
        if (measurements.get(item.key)?.fullRow ?? placements.get(item.key)?.fullRow ?? item.fullRow) fullRows.add(i);
        return measurements.get(item.key)?.height ?? (placements.get(item.key)?.committed ?
          placements.get(item.key)?.height : undefined) ?? item.height ?? 320;
      });
      items.forEach((item, i) => {
        // A skipped module cell is measured at zero height. It cannot start a
        // packed run, so it must not be a boundary either.
        if (placements.get(item.key)?.boundary && heights[i]) boundaries.add(i);
      });
      // Link a post to the post it quotes when both are loaded, and pack
      // each linked component as one unit in a single column (see
      // masonryPositions). Rebuilt per update from item metadata, so the
      // grouping always follows the currently loaded list.
      const indexByPostId = new Map();
      items.forEach((item, i) => {
        const postId = typeof item.key === 'string' && item.key.startsWith('post:')
          ? item.key.slice(5) : null;
        if (postId && !indexByPostId.has(postId)) indexByPostId.set(postId, i);
      });
      /** @type {Map<number, Set<number>>} */
      const linked = new Map();
      const link = (a, b) => {
        if (!linked.has(a)) linked.set(a, new Set());
        if (!linked.has(b)) linked.set(b, new Set());
        linked.get(a)?.add(b); linked.get(b)?.add(a);
      };
      items.forEach((item, i) => {
        if (fullRows.has(i) || !item.quotes) return;
        const j = indexByPostId.get(String(item.quotes));
        if (j !== undefined && j !== i && !fullRows.has(j)) link(i, j);
      });
      // Replies keep with their parent the same way: by parent status id or
      // conversation id from the native entry, or by the "Replying to"
      // handle matched to the nearest preceding post by that author.
      const indexByAuthor = new Map();
      items.forEach((item, i) => {
        if (fullRows.has(i) || !item.author) return;
        const list = indexByAuthor.get(item.author) ?? [];
        list.push(i); indexByAuthor.set(item.author, list);
      });
      items.forEach((item, i) => {
        if (fullRows.has(i)) return;
        const parent = item.repliesTo ? indexByPostId.get(String(item.repliesTo)) : undefined;
        if (parent !== undefined && parent !== i && !fullRows.has(parent)) { link(i, parent); return; }
        if (!item.repliesToHandle) return;
        const candidates = (indexByAuthor.get(item.repliesToHandle) ?? [])
          .filter((j) => j !== i && !fullRows.has(j));
        const before = candidates.filter((j) => j < i).at(-1);
        const fallback = before ?? candidates[0];
        if (fallback !== undefined) link(i, fallback);
      });
      const byConversation = new Map();
      items.forEach((item, i) => {
        if (fullRows.has(i) || !item.conversation) return;
        const list = byConversation.get(String(item.conversation)) ?? [];
        list.push(i); byConversation.set(String(item.conversation), list);
      });
      for (const members of byConversation.values()) {
        for (let k = 1; k < members.length; k++) link(members[0], members[k]);
      }
      // Thread segments from conversationPosition: a start member, the
      // members after it, and the end member are consecutive in list order
      // (verified on live DOM props). Link each consecutive pair; a segment
      // cut by the loaded window still groups its visible remainder. Any
      // post without thread flags (or a full row) closes the segment.
      let threadSegment = [];
      const flushThread = () => {
        for (let k = 1; k < threadSegment.length; k++) link(threadSegment[k - 1], threadSegment[k]);
        threadSegment = [];
      };
      items.forEach((item, i) => {
        if (fullRows.has(i) || !item.thread) { flushThread(); return; }
        if (item.threadStart || !threadSegment.length) { flushThread(); threadSegment = [i]; }
        else threadSegment.push(i);
        if (item.threadEnd) flushThread();
      });
      flushThread();
      /** @type {number[][]} */
      const groups = [], groupedSeen = new Set();
      for (const start of linked.keys()) {
        if (groupedSeen.has(start)) continue;
        const component = [], stack = [start];
        while (stack.length) {
          const at = stack.pop();
          if (at === undefined || groupedSeen.has(at)) continue;
          groupedSeen.add(at); component.push(at);
          for (const next of linked.get(at) ?? []) stack.push(next);
        }
        component.sort((a, b) => a - b);
        if (component.length > 1) groups.push(component);
      }
      const layout = masonryPositions(heights, columns, width, 12, fullRows,
        items.map((item) => placements.get(item.key)?.column), boundaries, groups);
      items.forEach((item, i) => {
        const measuredWidth = measurements.get(item.key)?.width ?? placements.get(item.key)?.measuredWidth;
        const committed = measuredWidth !== undefined;
        // A full-row row owns no column of its own, so it must not erase the
        // column its card already owns: the next round may hand it back as a
        // card, and it has to return there instead of hopping columns.
        const column = layout.columns[i] ?? (fullRows.has(i) ? placements.get(item.key)?.column : undefined);
        // Estimated offscreen entries have not been placed yet. Their predictions
        // may change; measured/rendered identities commit their column just once.
        placements.set(item.key, { column:committed ? column : undefined,
          boundary:boundaries.has(i), fullRow:fullRows.has(i), committed, measuredWidth, height:heights[i] });
      });
      return { ...layout, heights, cleared };
    },
    startRun(key) {
      const placed = placements.get(key);
      if (placed) placed.boundary = true;
    },
    measure(key, height, width, fullRow, columns = masonryColumnCount(width)) {
      const measuredWidth = fullRow ? width : masonryCardWidth(width, columns);
      const before = measurements.get(key), placed = placements.get(key);
      const changed = before?.height !== height || before?.width !== measuredWidth || placed?.fullRow !== fullRow;
      if (placed && placed.fullRow !== fullRow) {
        // Keep the committed column. A card that is momentarily classified as a
        // full-row row must return to where it was, not to the shortest column.
        placed.fullRow = fullRow;
      }
      measurements.delete(key);
      measurements.set(key, { height, width:measuredWidth, fullRow });
      while (measurements.size > 2000) measurements.delete(measurements.keys().next().value);
      return changed;
    },
    // A cell first seen without a permalink is measured under its cell:<n>
    // key; when the permalink resolves a round late the item becomes
    // post:<id> and the measurement must follow, not fall back to 320px.
    // Never overwrite an entry that already exists under the new key.
    aliasKey(from, to) {
      if (!from || from === to) return false;
      let moved = false;
      const measured = measurements.get(from);
      if (measured && !measurements.has(to)) {
        measurements.delete(from); measurements.set(to, measured); moved = true;
      }
      const placed = placements.get(from);
      if (placed && !placements.has(to)) {
        placements.delete(from); placements.set(to, placed); moved = true;
      }
      return moved;
    },
    hasMeasurement(key) {
      const measured = measurements.get(key), placed = placements.get(key);
      // Old heights remain useful estimates, but are not current measurements
      // when a cap changes card width without changing the feed width.
      const width = (measured?.fullRow ?? placed?.fullRow) ? currentWidth : masonryCardWidth(currentWidth, count);
      return (measured?.width ?? placed?.measuredWidth) === width;
    },
    size: () => ({ placements:placements.size, measurements:measurements.size }),
  };
}

// Recognize immutable native entry IDs, not an item's index, height or position.
export function masonryEntry(entry) {
  const item = entry?.item ?? entry;
  const valid = (value) => ['string', 'number'].includes(typeof value) &&
    String(value).trim() !== '' && (typeof value !== 'number' || Number.isFinite(value));
  // Native wrappers can own the list identity while item owns the render data,
  // or item can itself be the list key. Position is not an identity field.
  const ids = [item?.id, item?.entryId, item?.key, entry?.itemId, entry?.id, entry?.entryId, entry?.key,
    typeof item === 'object' ? undefined : item].filter(valid);
  const id = ids[0];
  if (id === undefined) return null;
  // List/promoted wrapper keys are not post IDs. A recognized own-post ID in
  // another explicit identity field wins, but conflicting post IDs never do.
  const posts = new Set(ids.map((id) => /^(?:tweet-|post-)?(\d+)$/.exec(String(id))?.[1]).filter(Boolean));
  if (posts.size > 1) return null;
  const post = [...posts][0];
  // Reply linkage when the native entry carries it (legacy tweet fields under
  // several known shapes). Only links the layout grouping; absence just
  // packs the post normally.
  const digits = (value) => (typeof value === 'string' || typeof value === 'number') &&
    /^\d+$/.test(String(value)) ? String(value) : null;
  const repliesTo = digits(entry?.inReplyToStatusId) ?? digits(entry?.in_reply_to_status_id_str) ??
    digits(entry?.inReplyTo) ?? digits(item?.inReplyToStatusId) ??
    digits(item?.in_reply_to_status_id_str) ?? digits(item?.legacy?.in_reply_to_status_id_str) ??
    digits(entry?.legacy?.in_reply_to_status_id_str) ?? digits(entry?.tweet?.in_reply_to_status_id_str);
  const conversation = digits(entry?.conversationId) ?? digits(entry?.conversation_id_str) ??
    digits(entry?.conversationIdStr) ?? digits(item?.conversation_id_str) ??
    digits(item?.legacy?.conversation_id_str) ?? digits(entry?.legacy?.conversation_id_str) ??
    digits(entry?.tweet?.conversation_id_str);
  const thread = entry?.conversationPosition ?? item?.conversationPosition;
  const threadStart = thread && typeof thread === 'object' && thread.isStart === true;
  const threadEnd = thread && typeof thread === 'object' && thread.isEnd === true;
  return { key:post ? `post:${post}` : `entry:${id}`, post, entry,
    height:Number.isFinite(entry.height) && entry.height > 0 ? entry.height : 320,
    ...(repliesTo && repliesTo !== post ? { repliesTo } : {}),
    ...(conversation ? { conversation } : {}),
    ...(thread && typeof thread === 'object' ? { thread:true } : {}),
    ...(threadStart ? { threadStart:true } : {}), ...(threadEnd ? { threadEnd:true } : {}) };
}

export function matchMasonryCells(cells, items, rendered) {
  const byPost = new Map(items.filter((item) => item.post).map((item) => [item.post, item]));
  const matched = cells.map((cell) => ({ ...cell, item:cell.post ? byPost.get(cell.id) : null }));
  const rows = rendered.filter((item) => !item.post);
  const nonPosts = matched.filter((cell) => !cell.post);
  // Non-post children have no permalink. Match a unique loading row, or a
  // unique row bracketed by the same own-post identities, never rendered[i].
  matched.forEach((cell, i) => {
    if (cell.post) return;
    if (rows.length === 1 && nonPosts.length === 1) { cell.item = rows[0]; return; }
    const before = matched.slice(0, i).findLast((cell) => cell.post);
    const after = matched.slice(i + 1).find((cell) => cell.post);
    const start = before ? rendered.indexOf(before.item) : -1;
    const end = after ? rendered.indexOf(after.item) : rendered.length;
    if ((before && start < 0) || end < 0 || start >= end) return;
    const between = rendered.slice(start + 1, end).filter((item) => !item.post);
    if (between.length === 1) cell.item = between[0];
  });
  const counts = new Map();
  for (const cell of matched) if (cell.item) counts.set(cell.item.key, (counts.get(cell.item.key) || 0) + 1);
  // Multiple DOM cards for one candidate (or multiple posts in one cell) cannot
  // safely own a persistent measurement. Layout can still use local geometry.
  return matched.map((cell) => counts.get(cell.item?.key) > 1 || cell.postCount > 1 ? { ...cell, item:null } : cell);
}

export function masonryWindow(layout, top, height) {
  const visible = [], near = [];
  layout.positions.forEach((p, i) => {
    const bottom = p.top + layout.heights[i];
    if (bottom >= top && p.top <= top + height) visible.push(i);
    if (bottom >= top - 800 && p.top <= top + height + 800) near.push(i);
  });
  const indices = visible.length ? visible : near;
  let start = indices.length ? indices[0] : Math.max(0, layout.positions.length - LIMIT);
  const last = indices.at(-1) ?? start;
  // A pathological tall column can span more than one contiguous native window.
  // Prefer native fallback to silently dropping visible posts or unbounding DOM.
  if (last - start >= LIMIT) return null;
  if (near.length && last - near[0] < LIMIT) start = near[0];
  const end = Math.min(layout.positions.length, Math.max(last + 1, start + LIMIT));
  return { start, end };
}

export function initMasonry({ read, write, permalink }) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const preference = read('xpsMasonryEnabled');
  let enabled = preference !== false && preference !== 'false';
  let maximumColumns = parseColumnLimit(read(MAX_COLUMNS_KEY));
  let active = null;
  let bridge = null;
  let timer = 0;
  let lastRoute = location.pathname + location.search;
  let lastFetch = 0;
  let fetchTimer = 0;
  let viewportDirty = true;
  let layoutDirty = true;
  let containerWidth = 0;
  let refreshFrame = 0;
  const observed = new Set();
  let placement = createMasonryLayout();
  let cellGeometry = new WeakMap();
  const cellIds = createCellIdentities();
  let activeRoute = '';
  let hiddenComposer = null;
  /** @type {Element | null} */
  let cachedPrimary = null;
  /** @type {Element | null} */
  let cachedSection = null;
  /** @type {Element | null} */
  let cachedBox = null;
  let rejected = new WeakMap();
  let status = 'waiting for feed';
  let retryContainer = null, retryCount = 0, retryTimer = 0, rejectRetryTimer = 0;
  let bridgeReason = 'waiting for React bridge';
  const warnings = new Set();
  // Observation only: the probe reads finished passes and writes nothing back.
  const probe = createMasonryDebug();
  function warn(reason) {
    if (warnings.has(reason) || warnings.size >= 8) return;
    warnings.add(reason);
    console.warn('[XPostSaver masonry]', reason);
  }
  function setStatus(value) {
    if (status === value) return;
    status = value;
    if (value.startsWith('unsupported:') || (value.startsWith('waiting for ') && value !== 'waiting for feed')) warn(value);
    document.dispatchEvent(new Event('xps-masonry-status'));
  }
  // A bridge failure is usually a transient X teardown, not a verdict on
  // this container forever: latch it only for a short cooldown, then retry.
  // Without expiry one bad frame pinned the feed to native until the user
  // happened to navigate or toggle masonry.
  function reject(container, reason) {
    rejected.set(container, { reason, until: Date.now() + REJECT_COOLDOWN_MS });
    schedule();
    if (!rejectRetryTimer) {
      rejectRetryTimer = window.setTimeout(() => { rejectRetryTimer = 0; wake(); }, REJECT_COOLDOWN_MS + 50);
    }
  }
  function rejectedEntry(container) {
    const entry = container ? rejected.get(container) : undefined;
    if (!entry) return null;
    if (Date.now() >= entry.until) { rejected.delete(container); return null; }
    return entry;
  }
  function waitForBridge(container) {
    setStatus(bridgeReason);
    if (retryContainer !== container) { retryContainer = container; retryCount = 0; }
    if (retryTimer) return;
    const delay = [150, 350, 750, 1500, 3000][Math.min(retryCount++, 4)];
    if (!retryTimer && delay) retryTimer = window.setTimeout(() => { retryTimer = 0; schedule(); }, delay);
  }
  function wake() {
    layoutDirty = true;
    if (!retryTimer) retryCount = 0;
    schedule();
  }
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    // Our feed-height writes do not invalidate card geometry; parent-width
    // changes do, even when fixed-width cards have not resized yet.
    if (entries.some((entry) => entry.target !== active) || active?.clientWidth !== containerWidth) wake();
  }) : null;
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const firefoxBridge = typeof unsafeWindow !== 'undefined' &&
    typeof exportFunction === 'function' && typeof cloneInto === 'function';
  const unwrap = (value) => value?.wrappedJSObject ?? value;
  // Clone only our own data and empty containers. Keep native payloads (which
  // can contain functions) and their identities by reference.
  const pageValue = (value) => firefoxBridge ? unwrap(cloneInto(value, page)) : value;
  function pageCopy(source, fields, preservePrototype = false) {
    const target = pageValue({});
    if (preservePrototype) Object.setPrototypeOf(target, Object.getPrototypeOf(source));
    return Object.assign(target, source, fields);
  }

  // Hide the inline composer section while masonry owns the feed and the
  // composer is empty; release it again when masonry lets go or a draft appears.
  function syncComposer(container) {
    if (!cachedPrimary?.isConnected) {
      cachedPrimary = document.querySelector('[data-testid="primaryColumn"]');
    }
    const primary = cachedPrimary;
    // Reuse the found section while its composer box is still inside it and
    // no post has appeared there; the hide decision itself (draft/focus) is
    // still read live from the section on every pass below.
    let section = null;
    if (cachedSection && cachedBox?.isConnected && cachedSection.contains(cachedBox) &&
        !cachedSection.querySelector('article') &&
        !(container && cachedSection.contains(container))) {
      section = cachedSection;
    } else {
      section = primary ? inlineComposerSection(primary, container) : null;
      cachedSection = section;
      cachedBox = section ? (section.matches?.(COMPOSE_BOX) ? section : section.querySelector(COMPOSE_BOX)) : null;
    }
    if (hiddenComposer && hiddenComposer !== section) clearComposer();
    if (!section || section === primary) return;
    const hide = !isComposeWriting(section);
    section.classList.toggle('xps-masonry-composer-skip', hide);
    hiddenComposer = hide ? section : null;
  }

  function clearComposer() {
    hiddenComposer?.classList.remove('xps-masonry-composer-skip');
    hiddenComposer = null;
    cachedSection = null;
    cachedBox = null;
  }

  function release() {
    clearComposer();
    if (refreshFrame) cancelAnimationFrame(refreshFrame);
    refreshFrame = 0;
    window.clearTimeout(fetchTimer);
    fetchTimer = 0;
    resize?.disconnect();
    for (const child of observed) clearChild(child);
    observed.clear();
    const scroller = bridge?.scroller;
    if (bridge) {
      for (const [name, entry] of bridge.originals) {
        if (bridge.scroller[name] !== entry.installed) continue;
        if (entry.own) bridge.scroller[name] = entry.value;
        else delete bridge.scroller[name];
      }
      bridge = null;
    }
    if (active) {
      active.classList.remove('xps-masonry-container');
      active.style.removeProperty('--xps-feed-height');
      for (const child of active.children) clearChild(child);
    }
    active = null;
    layoutDirty = true;
    placement = createMasonryLayout();
    cellGeometry = new WeakMap();
    activeRoute = '';
    document.dispatchEvent(new Event('xps-masonry-change'));
    try { scroller?._handleScroll(); } catch { /* Native route may already be gone. */ }
  }

  function clearChild(child) {
    child.classList.remove('xps-masonry-item', 'xps-masonry-skip');
    for (const name of ['--xps-card-x', '--xps-card-y', '--xps-card-width']) child.style.removeProperty(name);
  }

  function discover() {
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!primary) return null;
    let best = null, count = 1;
    for (const post of outerPosts(primary, 16)) {
      for (let node = post.parentElement, depth = 0; node && node !== primary && depth < 9; node = node.parentElement, depth++) {
        const n = [...node.children].filter((child) => child.matches(POST) || outerPosts(child).length === 1).length;
        if (n > count) { best = node; count = n; }
      }
    }
    return best;
  }

  function refresh(scroller) {
    if (refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = 0;
      if (bridge?.scroller === scroller) refreshNow(scroller);
    });
  }

  function refreshNow(scroller) {
    try {
      // The normalizing scroller selects its anchor before measuring mounted
      // heights. Let its native update entry point perform that whole sequence.
      if (typeof scroller._getListOffset !== 'function' && typeof scroller._measureRelativeViewportRect === 'function' &&
          typeof scroller._getAnchor === 'function' &&
          typeof scroller._updateRenderedItems === 'function') {
        const rect = scroller._measureRelativeViewportRect();
        scroller._updateRenderedItems(scroller._getAnchor(rect), rect);
        return;
      }
    } catch { /* Fall back to the instance's native scroll entry point. */ }
    try { scroller._handleScroll(); } catch {
      if (active) reject(active, 'unsupported: native refresh failed');
      schedule();
    }
  }

  function connect(container) {
    // Access the page's React properties through the manager's page-world grant,
    // not an inline script (which a site's CSP can block).
    const native = page.document.querySelector('[data-xps-scroller]');
    bridgeReason = 'waiting for page-world list';
    if (!native) return null;
    const key = Object.keys(native).find((name) => name.startsWith('__reactFiber$'));
    bridgeReason = 'waiting for React bridge';
    if (!key) return null;
    let fiber = native[key];
    let scroller = null, fetch = null;
    for (let depth = 0; fiber && depth < 80; depth++, fiber = fiber.return) {
      if (!scroller && typeof fiber.stateNode?._getRenderCandidates === 'function') scroller = fiber.stateNode;
      for (const props of [fiber.memoizedProps, fiber.stateNode?.props]) {
        if (!fetch && typeof props?.onNearBottom === 'function') fetch = () => props.onNearBottom();
        if (!fetch && typeof props?.onNearEnd === 'function') fetch = () => props.onNearEnd();
      }
    }
    bridgeReason = !scroller ? 'waiting for native scroller' : !fetch ?
      'waiting for native pagination callback' : 'unsupported: native scroll method missing';
    if (!scroller || !fetch || typeof scroller._handleScroll !== 'function') return null;
    /** @typedef {{key:string|symbol, post?:string, entry:unknown, height:number, repliesTo?:string, conversation?:string, quotes?:string, author?:string, repliesToHandle?:string, thread?:boolean, threadStart?:boolean, threadEnd?:boolean}} WindowItem */
    const state = { scroller, fetch, originals: new Map(),
      items:/** @type {WindowItem[]} */ ([]), rendered:/** @type {WindowItem[]} */ ([]), geometry:{ positions:[], heights:[] },
      start:0, width:0, geometryDirty:true };
    const replace = (name, wrapper) => {
      const installed = firefoxBridge ? unwrap(exportFunction(wrapper, page)) : wrapper;
      state.originals.set(name, { own: Object.hasOwn(scroller, name), value: scroller[name], installed });
      scroller[name] = installed;
    };
    const original = scroller._getRenderCandidates;
    const candidates = function (...args) {
      // Use our own invocation/array methods rather than passing sandbox
      // argument arrays or callbacks to page-world built-ins.
      const result = Reflect.apply(original, scroller, args);
      // An optional external engine may wrap this method after us. Once released,
      // such a retained wrapper must be a transparent native pass-through.
      if (bridge !== state) return result;
      const positioned = result?.allItemsWithPositions;
      if (!Array.isArray(positioned)) {
        reject(container, 'unsupported: candidate envelope');
        schedule();
        return result;
      }
      const parsedEntries = Array.from(positioned, masonryEntry);
      const counts = new Map();
      for (const item of parsedEntries) if (item) counts.set(item.key, (counts.get(item.key) || 0) + 1);
      const next = parsedEntries.map((parsed, index) => {
        if (parsed && counts.get(parsed.key) === 1) return parsed;
        const entry = positioned[index];
        // Opaque slots own geometry/measurements, never semantic post identity.
        // Keep them across rendered windows without requiring a native ID.
        return { key:typeof state.items[index]?.key === 'symbol' ? state.items[index].key : Symbol(`native slot ${index}`), entry,
          height:Number.isFinite(entry?.height) && entry.height > 0 ? entry.height : 320 };
      });
      const changed = next.length !== state.items.length || next.some((item, i) =>
        item.key !== state.items[i].key || item.height !== state.items[i].height);
      if (changed) state.geometryDirty = true;
      state.items = next;
      const items = state.items;
      const width = container.clientWidth;
      if (!Number.isFinite(width) || width <= 0) return result;
      const dirty = state.geometryDirty || state.width !== width;
      if (dirty) {
        state.geometry = placement.update(items, width, masonryColumnCount(width, maximumColumns));
        state.width = width;
        state.geometryDirty = false;
      }
      const layout = state.geometry;
      const y = Math.max(0, -container.getBoundingClientRect().top);
      const slice = masonryWindow(layout, y, innerHeight);
      if (!slice) { reject(container, 'unsupported: visible window exceeds safe limit'); return result; }
      // Native positions remain native. A new cell's native height-cache miss
      // normally hides it until a later native update. We size mounted cells
      // before paint, so request visible cells without changing the cache.
      const windowChanged = slice.start !== state.start || slice.end - slice.start !== state.rendered.length;
      state.rendered = items.slice(slice.start, slice.end);
      state.start = slice.start;
      rejected.delete(container);
      if (dirty || windowChanged) wake();
      const demand = pageValue(/** @type {any[]} */ ([]));
      for (let i = slice.start; i < slice.end; i++) {
        const entry = positioned[i];
        demand[i - slice.start] = entry?.visible === false && entry.itemId != null && Number.isFinite(entry.offset)
          ? pageCopy(entry, { visible:true }, true) : entry;
      }
      return pageCopy(result, { allItemsWithPositions:positioned, newRenderedItems:demand,
        slice:pageValue(slice), arePreferredItemsRendered:true });
    };
    try {
      replace('_getRenderCandidates', candidates);
      // Native cells normally use scalar offsets and normalize their origin in
      // the setState callback. Our CSS does not use those offsets. Supply the
      // same native anchor in its zero-origin frame *after* native measurement,
      // so that callback has no second scroll correction to apply.
      const update = scroller._updateRenderedItems;
      if (typeof update === 'function' && typeof scroller._getListOffset === 'function') {
        replace('_updateRenderedItems', function (anchor, ...rest) {
          if (firefoxBridge) anchor = unwrap(anchor);
          if (bridge === state && Number.isFinite(anchor?.offset)) {
            try {
              const offset = scroller._getListOffset(anchor);
              if (Number.isFinite(offset) && offset !== 0) {
                const aligned = pageCopy(anchor, { offset:anchor.offset - offset });
                if (scroller._getListOffset(aligned) === 0) anchor = aligned;
              }
            } catch { /* Unknown anchor schema: preserve the native transaction. */ }
          }
          return Reflect.apply(update, scroller, [anchor, ...rest]);
        });
      }
      if (typeof scroller._getIsHeightsReady === 'function') replace('_getIsHeightsReady', () => true);
    } catch {
      for (const [name, entry] of state.originals) {
        if (scroller[name] === entry.installed) {
          if (entry.own) scroller[name] = entry.value;
          else delete scroller[name];
        }
      }
      bridgeReason = 'unsupported: native methods not writable';
      return null;
    }
    return state;
  }

  function apply() {
    timer = 0;
    const probeStarted = probe.beginPass();
    if (lastRoute !== location.pathname + location.search) {
      rejected = new WeakMap();
      retryCount = 0;
    }
    lastRoute = location.pathname + location.search;
    const detail = /\/status\/\d+(?:\/|$)/.test(location.pathname);
    if (!enabled || detail || innerWidth < 700 || !resize) {
      if (active) release();
      window.clearTimeout(retryTimer); retryTimer = 0;
      setStatus(!enabled ? 'off' : detail ? 'native: post detail' : innerWidth < 700 ? 'native: narrow window' : 'unsupported: ResizeObserver unavailable');
      return;
    }
    if (active && activeRoute !== lastRoute) release();
    // A separately installed external engine owns its layout, never patch it twice.
    if (document.querySelector('[data-testid="primaryColumn"] .xopt-masonry-container')) { if (active) release(); setStatus('active: external engine'); return; }
    const container = !layoutDirty && active?.isConnected ? active : discover();
    if (active && active !== container) release();
    const rejection = container ? rejectedEntry(container) : null;
    if (!container || rejection) {
      if (active) release();
      setStatus(container ? rejection.reason : 'waiting for feed');
      return;
    }
    if (!active) {
      // Absolute/transformed native lists require an available, recognized bridge.
      const virtual = [...container.children].some((child) => {
        const s = getComputedStyle(child);
        return s.position === 'absolute' || s.transform !== 'none';
      });
      if (virtual) {
        container.setAttribute('data-xps-scroller', '');
        try { bridge = connect(container); } catch { bridge = null; bridgeReason = 'waiting for page-world access'; }
        container.removeAttribute('data-xps-scroller');
        if (!bridge) { waitForBridge(container); return; }
      }
      window.clearTimeout(retryTimer); retryTimer = 0;
      retryContainer = null; retryCount = 0;
      active = container;
      resize.observe(container);
      activeRoute = lastRoute;
      viewportDirty = true;
      layoutDirty = true;
    }
    if (bridge && viewportDirty) {
      const layout = bridge.geometry;
      const slice = masonryWindow(layout, Math.max(0, -container.getBoundingClientRect().top), innerHeight);
      const wanted = slice && bridge.items.slice(slice.start, slice.end);
      if (!bridge.items.length || !wanted || wanted.length !== bridge.rendered.length ||
          wanted.some((item, i) => item.key !== bridge.rendered[i].key)) refresh(bridge.scroller);
      const lateRejection = rejectedEntry(container);
      if (lateRejection) { release(); setStatus(lateRejection.reason); return; }
    }
    viewportDirty = false;
    if (!layoutDirty) {
      checkNearEnd(container);
      return;
    }
    const children = [...container.children];
    const width = container.clientWidth;
    if (!Number.isFinite(width) || width <= 0) return;
    layoutDirty = false;
    containerWidth = width;
    const columns = masonryColumnCount(width, maximumColumns);
    const cardWidth = masonryCardWidth(width, columns);
    /** @type {Array<[string, string]>} */
    const keyAliases = [];
    const probeOn = probe.on();
    // One post scan per child, shared by the module scan and the cell list.
    /** @type {Map<Element, Element[]>} */
    const postsOf = new Map(children.map((child) =>
      [child, child.matches(POST) ? [child] : outerPosts(child)]));
    // Unwanted timeline modules leave the cell list before identity, layout or
    // measurement sees them, so a re-render or scroll re-scan removes them again.
    const skip = suggestionRun(children.map((child) => ({
      node: child, post: (postsOf.get(child) ?? []).length > 0 })));
    // The inline home composer is not a card either: it leaves the cell list the
    // same way and measures as a zero-height band, so the posts move up to the
    // container top with no gap.
    // A cell already known to hold a post can never be the composer
    // (isComposeCell rejects post descendants), so do not rescan it.
    for (const child of composeCells(children.filter((child) => !(postsOf.get(child) ?? []).length))) skip.add(child);
    syncComposer(container);
    const domCells = children.map((child) => {
      const posts = postsOf.get(child) ?? [];
      const post = posts[0];
      const url = post && permalink(post);
      const id = url && /\/status\/(\d+)/.exec(url)?.[1];
      // A cell with no post is only a full-width barrier when it is not an ad:
      // promoted cards carry their own markers and belong in a column. For a
      // cell that has a post, the promoted scan cannot change layout; it
      // only feeds probe labeling, so skip its selector scans when the
      // probe is off (the production default).
      const promoted = post && !probeOn ? false : isPromotedCell(/** @type {Element} */ (child));
      const skipped = skip.has(/** @type {Element} */ (child));
      const fullRow = skipped || (!post && !promoted);
      // Match posts by own identity even if React has not committed the requested slice yet.
      // A permalink can arrive a round late: this node may already have been
      // measured under its cell:<n> key, so alias that key onto the resolved
      // identity before update() prunes it as unwanted.
      const knownKey = cellIds.peek(/** @type {Element} */ (child));
      const key = id ? `post:${id}` : url || cellIds.keyFor(/** @type {Element} */ (child), '');
      if (knownKey && knownKey !== key && knownKey.startsWith('cell:')) keyAliases.push([knownKey, key]);
      const quotes = post && id ? quotedStatusId(post, id, permalink) : null;
      const author = post && id ? postAuthorHandle(post, id) : null;
      const repliesToHandle = post && id ? replyParentHandle(post, id) : null;
      const thread = post && id ? conversationThread(post, id) : null;
      const item = { key, fullRow, promoted, skip:skipped, ...(quotes ? { quotes } : {}),
        ...(author ? { author } : {}), ...(repliesToHandle ? { repliesToHandle } : {}),
        ...(thread ? { thread:true } : {}),
        ...(thread?.start ? { threadStart:true } : {}), ...(thread?.end ? { threadEnd:true } : {}) };
      return { child, item, id, post:!!post, postCount:posts.length, fullRow, promoted, skip:skipped,
        quotes, author, repliesToHandle, thread:!!thread, threadStart:!!thread?.start, threadEnd:!!thread?.end };
    });
    let rendered = bridge?.rendered;
    const committedOffsets = new Map();
    // Requested and committed arrays need not coincide. Native state carries
    // the keys of the actual commit (including normalized envelopes).
    const renderedItems = bridge?.scroller.state?.renderedItems;
    if (Array.isArray(renderedItems)) {
      const byId = new Map();
      for (const item of bridge.items) {
        const id = item.entry?.itemId ?? item.entry;
        byId.set(id, byId.has(id) ? null : item);
      }
      const committed = Array.from(renderedItems, (entry) => {
        const item = byId.get(entry?.itemId ?? entry);
        if (item && Number.isFinite(entry?.offset)) {
          committedOffsets.set(entry.offset, committedOffsets.has(entry.offset) ? null : item);
        }
        return item;
      });
      if (committed.every(Boolean)) rendered = committed;
    }
    let cells = bridge ? matchMasonryCells(domCells, bridge.items, rendered) : domCells;
    if (bridge) {
      // Geometry ownership is not post identity. An opaque native row can still
      // own its physical slot. Never repack a moving DOM window from zero or
      // replace every preceding height with the current window's average.
      const nativeTop = (entry) => typeof entry?.position === 'number' ? entry.position :
        entry?.position?.top ?? entry?.top ?? entry?.offset;
      const used = new Set(cells.filter((cell) => cell.item).map((cell) => cell.item.key));
      cells = cells.map((cell) => {
        if (cell.item) return cell;
        const { child } = cell;
        const signature = `${cell.id || ''}:${child.style.transform}:${child.style.top}`;
        const previous = cellGeometry.get(child);
        let item = previous?.signature === signature &&
          bridge.items.find((item) => item.key === previous.key && !used.has(item.key));
        const transform = /translate(?:3d|Y)?\(([^)]+)\)/.exec(child.style.transform);
        const coordinates = transform?.[1].split(',').map((value) => Number.parseFloat(value));
        const y = coordinates && coordinates.length > 1 ? coordinates[1] : coordinates?.[0];
        const offset = Number.isFinite(y) ? y : Number.parseFloat(child.style.top);
        const committed = committedOffsets.get(offset);
        if (committed && !used.has(committed.key)) item = committed;
        if (!item && Number.isFinite(offset)) item = rendered.find((item) =>
          !used.has(item.key) && nativeTop(item.entry) === offset);
        // Last-resort geometry association for new/opaque shapes. It does not
        // confer a permalink, saved-post identity or shortcut target.
        if (!item) item = rendered.find((item) => !used.has(item.key));
        // No identity evidence at all: keep this node's own slot. A fresh
        // Symbol here lost the measurement on the next round.
        if (!item) {
          const previousKey = cellIds.peek(child);
          const freshKey = cellIds.keyFor(child, cell.id || '');
          // Re-minting on a newly resolved id must carry the measurement over.
          if (previousKey && previousKey !== freshKey && previousKey.startsWith('cell:')) {
            keyAliases.push([previousKey, freshKey]);
          }
          item = { key:freshKey, entry:null, height:320 };
        }
        used.add(item.key);
        cellGeometry.set(child, { key:item.key, signature, paintedKey:previous?.paintedKey });
        return { ...cell, item };
      });
    }
    const nativeKeys = new Set(bridge?.items.map((item) => item.key));
    let items = bridge ? [...bridge.items, ...cells.filter((cell) => !nativeKeys.has(cell.item?.key)).map((cell) => cell.item)] :
      cells.map((cell) => cell.item);
    // Native bridge items carry no DOM-derived link metadata: borrow the
    // quote/author/reply links from the matched DOM cells so
    // loaded-but-unmounted partners still group.
    const linkByKey = new Map();
    for (const cell of cells) {
      if (!cell.item?.key) continue;
      const link = {};
      if (cell.quotes) link.quotes = cell.quotes;
      if (cell.author) link.author = cell.author;
      if (cell.repliesToHandle) link.repliesToHandle = cell.repliesToHandle;
      if (cell.thread) link.thread = true;
      if (cell.threadStart) link.threadStart = true;
      if (cell.threadEnd) link.threadEnd = true;
      if (Object.keys(link).length) linkByKey.set(cell.item.key, link);
    }
    if (linkByKey.size) {
      items = items.map((item) => item && linkByKey.has(item.key) ? { ...item, ...linkByKey.get(item.key) } : item);
    }
    const renderer = placement;
    window.clearTimeout(retryTimer); retryTimer = 0;
    retryContainer = null; retryCount = 0;
    if (!container.classList.contains('xps-masonry-container')) {
      container.classList.add('xps-masonry-container');
      document.dispatchEvent(new Event('xps-masonry-change'));
    }
    for (const [from, to] of keyAliases) renderer.aliasKey(from, to);
    const provisional = renderer.update(items, width, columns);
    const mounted = new Map(cells.map((cell) => [cell.item?.key, cell.child]));
    // A disconnected cold window starts a new packed run. Refining its
    // unresolved prefix can then translate it, but cannot shear its columns.
    let anchor = null;
    const feedTop = container.getBoundingClientRect().top;
    for (let i = 0; bridge && i < items.length; i++) {
      const item = items[i];
      // A skipped module cell is gone from the page: it must not open a run.
      if (item.skip || !mounted.has(item.key)) continue;
      if (i && !renderer.hasMeasurement(item.key) && !renderer.hasMeasurement(items[i - 1].key) &&
          !mounted.has(items[i - 1].key)) renderer.startRun(item.key);
      // Prefer a surviving painted cell, not a request-time scroll position.
      const child = mounted.get(item.key);
      const painted = observed.has(child) && child.style.getPropertyValue('--xps-card-y') !== '' &&
        cellGeometry.get(child)?.paintedKey === item.key;
      const screen = (painted ? Number.parseFloat(child.style.getPropertyValue('--xps-card-y')) :
        provisional.positions[i].top) + feedTop;
      if (window.scrollY > 0 && feedTop < 0 && screen < innerHeight && screen + provisional.heights[i] > 0 &&
          (!anchor || painted > anchor.painted || (painted === anchor.painted && Math.abs(screen) < Math.abs(anchor.screen)))) {
        anchor = { i, screen, painted };
      }
    }
    let layoutChanged = false;
    const positionStyle = (node, name, value) => {
      if (node.style.getPropertyValue(name) === value) return;
      node.style.setProperty(name, value);
      layoutChanged = true;
    };
    const wanted = new Set();
    cells.forEach(({ child, fullRow, skip }) => {
      child.classList.toggle('xps-masonry-skip', Boolean(skip));
      wanted.add(child);
      if (skip) return;
      if (!child.classList.contains('xps-masonry-item')) child.classList.add('xps-masonry-item');
      positionStyle(child, '--xps-card-width', `${fullRow ? width : cardWidth}px`);
    });
    for (const child of observed) if (!wanted.has(child)) {
      resize.unobserve(child);
      clearChild(child);
      observed.delete(child);
    }
    for (const child of wanted) if (!observed.has(child)) { observed.add(child); resize.observe(child, { box:'border-box' }); }
    cells.forEach(({ child, item, fullRow, skip }) => {
      if (!item) return;
      // A removed module is display:none, so it reserves no space: measure it as
      // a zero-height band instead of leaving the native height as a gap.
      if (skip) { renderer.measure(item.key, 0, width, true, columns); return; }
      const rect = child.getBoundingClientRect();
      const height = Math.ceil(rect.height);
      if (Number.isFinite(height) && height >= 0) renderer.measure(item.key, height, width, fullRow, columns);
    });
    const layout = renderer.update(items, width, columns);
    // Extra placeholders/duplicate DOM cells remain laid out, but cannot expand
    // the native candidate index space or become native identity owners.
    const geometry = bridge ? { ...layout, positions:layout.positions.slice(0, bridge.items.length),
      heights:layout.heights.slice(0, bridge.items.length) } : layout;
    const geometryChanged = bridge && (geometry.positions.length !== bridge.geometry.positions.length ||
      geometry.positions.some((p, i) => p.top !== bridge.geometry.positions[i].top || geometry.heights[i] !== bridge.geometry.heights[i]));
    const positions = new Map(items.map((item, i) => [item.key, layout.positions[i]]));
    cells.forEach(({ child, item, skip }) => {
      if (skip) return;
      const position = item && positions.get(item.key);
      if (!position) return;
      cellGeometry.set(child, { ...cellGeometry.get(child), paintedKey:item.key });
      positionStyle(child, '--xps-card-x', `${position.left}px`);
      positionStyle(child, '--xps-card-y', `${position.top}px`);
    });
    positionStyle(container, '--xps-feed-height', `${layout.height}px`);
    if (anchor) {
      const error = layout.positions[anchor.i].top + feedTop - anchor.screen;
      if (Math.abs(error) >= 1) window.scrollBy({ top:error, behavior:'instant' });
    }
    setStatus('active');
    if (layoutChanged) document.dispatchEvent(new Event('xps-masonry-change'));
    if (bridge) bridge.geometry = geometry;
    if (bridge && (geometryChanged || bridge.geometryDirty)) refresh(bridge.scroller);
    probe.endPass(probeStarted, { container, cells, items, layout, width, columns, cardWidth,
      measuredCount:probeOn ? items.filter((item) => item?.key !== undefined && renderer.hasMeasurement(item.key)).length : undefined });
    checkNearEnd(container, feedTop + layout.height);
  }

  function checkNearEnd(container, bottom) {
    const remaining = (bottom ?? container.getBoundingClientRect().bottom) - innerHeight;
    if (bridge?.fetch && remaining < 1800) {
      const wait = 1200 - (Date.now() - lastFetch);
      if (wait <= 0) {
        lastFetch = Date.now();
        try { bridge.fetch(); } catch { /* Native network/loading state owns retries. */ }
      } else if (!fetchTimer) {
        fetchTimer = window.setTimeout(() => { fetchTimer = 0; schedule(); }, wait + 1);
      }
    }
  }

  function schedule() {
    if (!timer) timer = window.setTimeout(apply, 60);
  }
  new MutationObserver((records) => {
    // Reconcile committed native children before their first paint. Never
    // measure an offscreen request merely because the producer returned it.
    if (bridge && active && records.some((r) => r.type === 'childList' && r.target === active)) {
      window.clearTimeout(timer);
      layoutDirty = true;
      apply();
      return;
    }
    if (records.some((r) => (r.type === 'attributes' && r.target instanceof Element &&
      r.target.closest('[data-testid="primaryColumn"]')) || [...r.addedNodes, ...r.removedNodes].some((n) =>
      n instanceof Element && !n.closest('#xps-masonry-keys, #xps-panel, #xps-layout-probe, .xps-save-btn, .xps-fact-btn') &&
      !n.matches('.xps-nav-toggle, #xps-masonry-keys, #xps-layout-probe')))) wake();
  }).observe(document.body, { subtree: true, childList: true, attributes:true, attributeFilter:['href'] });
  document.addEventListener('xps-navigation-change', () => {
    if (!active || active.clientWidth === containerWidth) return;
    window.clearTimeout(timer);
    layoutDirty = true;
    apply();
  });
  window.addEventListener('resize', () => { viewportDirty = true; wake(); });
  window.addEventListener('scroll', () => {
    viewportDirty = true;
    if (!active) wake();
    else schedule();
  }, { passive: true });
  window.addEventListener('popstate', wake);
  // A blur turns a focused composer back into a candidate for hiding, and a
  // zero-height band left as is can stay stale.
  document.addEventListener('focusout', wake);
  // No history/global monkey patch. Also catches pushState and delayed mounts.
  window.setInterval(() => { if (lastRoute !== location.pathname + location.search || (active && !active.isConnected) || (enabled && !active && !retryTimer)) wake(); }, 350);
  schedule();
  return {
    enabled: () => enabled,
    status: () => status,
    maximumColumns: () => maximumColumns,
    setMaximumColumns(value) {
      const next = parseColumnLimit(value);
      if (next === maximumColumns) return;
      const width = active?.clientWidth;
      const changesLayout = !active || masonryColumnCount(width, next) !== masonryColumnCount(width, maximumColumns);
      maximumColumns = next;
      write(MAX_COLUMNS_KEY, next ?? 'auto');
      if (!enabled || !changesLayout) return;
      if (bridge) bridge.geometryDirty = true;
      if (!active) rejected = new WeakMap();
      wake();
    },
    toggle() { enabled = !enabled; write('xpsMasonryEnabled', enabled); if (!enabled) release(); else { rejected = new WeakMap(); retryCount = 0; } schedule(); return enabled; },
  };
}

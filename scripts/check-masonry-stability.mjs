#!/usr/bin/env node
// Headless placement check for the masonry core.
//
// Runs the real `createMasonryLayout` / `masonryPositions` / promoted detection
// from src/masonry.js (bundled here only because the module imports its CSS) and
// asserts the two properties that were broken: a synthetic column set with a
// promoted card and a full-row row packs without holes or reordering, and an
// identical second round reproduces the first round's positions exactly.
//
// Usage: node scripts/check-masonry-stability.mjs
import { buildSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'xps-stability-'));
const bundle = join(work, 'masonry.mjs');
buildSync({
  entryPoints: [join(root, 'src', 'masonry.js')],
  outfile: bundle,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  logLevel: 'silent',
  loader: { '.css': 'text' },
});
const masonry = await import(pathToFileURL(bundle).href);
const { detectGaps } = await import(pathToFileURL(join(root, 'src', 'masonry-debug.js')).href);
rmSync(work, { recursive: true, force: true });

const WIDTH = 1000, COLUMNS = 3, GAP = 12;
const dom = new JSDOM('<!doctype html><body></body>');
const { document } = dom.window;

const results = [];
function check(name, run) {
  try { results.push({ name, ok: true, detail: String(run() ?? '') }); }
  catch (error) { results.push({ name, ok: false, detail: error.message }); }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The engine's own classification, with the old rule as the fallback so the
// same script measures the pre-fix code too.
const isPromoted = (cell) => typeof masonry.isPromotedCell === 'function' ? masonry.isPromotedCell(cell) : false;

function cell(markup) {
  const node = document.createElement('div');
  node.innerHTML = markup;
  return node;
}
const promotedCard = cell(`<article role="article">
  <div data-testid="User-Name"><span>Brand</span><span>Promoted</span></div>
  <div data-testid="tweetText">Buy the thing.</div></article>`);
const plainPost = cell(`<article role="article">
  <div data-testid="User-Name"><span>Person</span><span>@person</span><span>2h</span></div>
  <div data-testid="tweetText">A normal post.</div></article>`);
const loadingRow = cell('<div role="progressbar" aria-label="Loading"></div>');

function place(items) {
  const fullRows = new Set();
  items.forEach((item, index) => { if (item.fullRow) fullRows.add(index); });
  const layout = masonry.masonryPositions(items.map((item) => item.height), COLUMNS, WIDTH, GAP, fullRows);
  return { ...layout, heights: items.map((item) => item.height) };
}
function show(layout) {
  return layout.positions.map((position, index) =>
    `${index}:${Math.round(position.left)},${Math.round(position.top)} ${Math.round(position.width)}w`).join(' ');
}

check('promoted detection uses the card\'s own markers', () => {
  assert(typeof masonry.isPromotedCell === 'function', 'isPromotedCell is missing — the engine still classifies by "no <article>"');
  assert(isPromoted(promotedCard), 'a card labelled Promoted is not detected');
  assert(!isPromoted(plainPost), 'a normal post is treated as promoted');
  assert(!isPromoted(loadingRow), 'a loading row is treated as promoted');
  return 'promoted / plain / loading classified';
});

check('a promoted card packs as a normal card (no band, no hole)', () => {
  const fullRow = !promotedCard.matches('article') && !isPromoted(promotedCard);
  const items = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'cell:promoted', height: 300, fullRow },
    { key: 'post:4', height: 90 }, { key: 'post:5', height: 60 },
  ];
  const layout = place(items);
  const promoted = layout.positions[3];
  const holes = detectGaps(layout, GAP + 1);
  assert(!fullRow, 'the promoted card was classified full-row');
  assert(Math.round(promoted.width) === Math.round((WIDTH - GAP * (COLUMNS - 1)) / COLUMNS),
    `promoted card is ${Math.round(promoted.width)}px wide, expected one column`);
  assert(holes.length === 0, `holes left in the pack: ${JSON.stringify(holes)}`);
  return show(layout);
});

check('a full-row row keeps its band, order and lead-in', () => {
  const items = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'loader', height: 40, fullRow: true }, { key: 'post:4', height: 90 },
  ];
  const layout = place(items);
  const band = layout.positions[3];
  const before = layout.positions.slice(0, 3);
  const tallest = Math.max(...before.map((position, index) => position.top + items[index].height + GAP));
  assert(band.left === 0 && band.width === WIDTH, 'the full-row row is not full width');
  assert(band.top === tallest, `band starts at ${band.top}, expected ${tallest} (no overlap)`);
  assert(layout.positions[4].top === band.top + 40 + GAP,
    `the row after the band starts at ${layout.positions[4].top}, expected ${band.top + 40 + GAP}`);
  assert(same(before, place(items).positions.slice(0, 3)), 'items above the band changed place');
  return show(layout);
});

check('two identical rounds produce identical positions', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'post:4', height: 90 }, { key: 'post:5', height: 60 },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, false, COLUMNS);
  const first = state.update(items, WIDTH, COLUMNS);
  const second = state.update(items, WIDTH, COLUMNS);
  assert(same(first.positions, second.positions), `round 2 moved: ${show(first)} → ${show(second)}`);
  assert(same(first.columns, second.columns), 'round 2 reassigned columns');
  assert((second.cleared ?? 0) === 0, `round 2 cleared ${second.cleared} committed columns`);
  return show(second);
});

check('a card keeps its column across a late full-row classification', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'cell:promoted', height: 300, fullRow: false },
    { key: 'post:4', height: 90 }, { key: 'post:5', height: 60 },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, !!item.fullRow, COLUMNS);
  const home = state.update(items, WIDTH, COLUMNS).columns[3];
  // A native commit briefly reports the card as a full-width row.
  state.measure('cell:promoted', 320, WIDTH, true, COLUMNS);
  const band = state.update(items, WIDTH, COLUMNS);
  assert(band.columns[3] === undefined, 'the flipped card did not become a band');
  // It comes back as a card while the card above its column has grown, so the
  // shortest column is no longer the one it owns.
  state.measure('cell:promoted', 300, WIDTH, false, COLUMNS);
  state.measure('post:3', 400, WIDTH, false, COLUMNS);
  const back = state.update(items, WIDTH, COLUMNS);
  const again = state.update(items, WIDTH, COLUMNS);
  assert(home !== undefined, 'the promoted card never committed a column');
  assert(back.columns[3] === home,
    `the flip moved the card from column ${home} to column ${back.columns[3]}`);
  assert(same(back.positions, again.positions), 'the next identical round moved items');
  return `column ${home} kept across the flip; ${show(back)}`;
});

check('the who-to-follow module leaves no band and no hole', () => {
  assert(typeof masonry.suggestionRun === 'function', 'suggestionRun is missing — the module stays a full-row band');
  const module = [
    cell('<h2 role="heading"><span>Who to follow</span></h2>'),
    cell('<div data-testid="UserCell">Account A</div>'),
    cell('<div data-testid="UserCell">Account B</div>'),
    cell('<a href="/i/connect_people">Show more</a>'),
  ];
  const entries = [
    { node: plainPost, post: true }, ...module.map((node) => ({ node, post: false })),
    { node: plainPost, post: true },
  ];
  const hidden = masonry.suggestionRun(entries);
  assert(hidden.size === module.length, `${hidden.size} of ${module.length} module cells were hidden`);
  assert(!hidden.has(plainPost), 'a post was hidden with the module');
  // Hidden means display:none, so the engine measures a zero-height band.
  const layout = place([
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'cell:module', height: 0, fullRow: true },
    { key: 'post:4', height: 90 },
  ]);
  const holes = detectGaps(layout, GAP + 1);
  assert(holes.length === 0, `the module left a hole: ${JSON.stringify(holes)}`);
  // The next post packs at the shortest column bottom (80+12), not at the
  // module band, and the band itself reserves no height.
  assert(layout.positions[4].top === 92,
    `the post after the module starts at ${layout.positions[4].top}, expected 92`);
  assert(layout.positions[3].top === 262 && layout.positions[3].top > layout.positions[4].top,
    `the zero-height module band reserved space at ${layout.positions[3].top}`);
  return `${hidden.size} cells hidden; ${show(layout)}`;
});

check('a rows-only window still hides the module rows', () => {
  // Fast scroll: the bridge unmounts the heading, the rows stay mounted.
  const [a, spacer, b] = [
    cell('<div data-testid="UserCell">Account A</div>'),
    cell('<div></div>'),
    cell('<div data-testid="UserCell">Account B</div>'),
  ];
  const entries = [
    { node: plainPost, post: true }, { node: a, post: false }, { node: spacer, post: false },
    { node: b, post: false }, { node: plainPost, post: true }, { node: loadingRow, post: false },
  ];
  const hidden = masonry.suggestionRun(entries);
  assert(hidden.size === 3, `${hidden.size} of 3 rows-only cells were hidden`);
  assert(hidden.has(a) && hidden.has(b), 'a row whose heading left the window came back');
  assert(!hidden.has(plainPost), 'a post was hidden in a rows-only window');
  assert(!hidden.has(loadingRow), 'the loading row was hidden');
  return `${hidden.size} cells hidden, post and loading row kept`;
});

check('an inert cell inside the module does not truncate it', () => {
  const [heading, a, divider, b, more] = [
    cell('<h2 role="heading"><span>Who to follow</span></h2>'),
    cell('<div data-testid="UserCell">Account A</div>'),
    cell('<hr>'),
    cell('<div data-testid="UserCell">Account B</div>'),
    cell('<a href="/i/connect_people">Show more</a>'),
  ];
  const entries = [
    { node: plainPost, post: true }, ...[heading, a, divider, b, more].map((node) => ({ node, post: false })),
    { node: plainPost, post: true },
  ];
  const hidden = masonry.suggestionRun(entries);
  assert(hidden.size === 5, `${hidden.size} of 5 module cells were hidden around the inert cell`);
  assert(!hidden.has(plainPost), 'a post was hidden with the module');
  return '5 of 5 hidden across a spacer';
});

check('a skipped zero-height cell is not a run boundary', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 }, { key: 'post:3', height: 80 },
    { key: 'cell:module', height: 0, fullRow: true }, { key: 'post:4', height: 90 },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, Boolean(item.fullRow), COLUMNS);
  state.update(items, WIDTH, COLUMNS);
  state.startRun('cell:module');
  const layout = state.update(items, WIDTH, COLUMNS);
  assert(layout.positions[4].top === 92,
    `the post after the module starts at ${layout.positions[4].top}, expected 92 (no leveling)`);
  return show(layout);
});

check('the Spanish module label is recognized', () => {
  const heading = cell('<h2 role="heading"><span>A quién seguir</span></h2>'),
    footer = cell('<a href="/i/connect_people">Mostrar más</a>');
  assert(masonry.isSuggestionCell(heading), 'the Spanish heading is not recognized');
  const hidden = masonry.suggestionRun([{ node: heading, post: false }, { node: footer, post: false }]);
  assert(hidden.size === 2, `${hidden.size} of 2 Spanish module cells were hidden`);
  return 'heading and footer recognized';
});

check('the inline composer cell is recognized, and never a post', () => {
  assert(typeof masonry.isComposeCell === 'function', 'isComposeCell is missing — the inline composer stays a full-row band');
  const composer = cell(`<div data-testid="tweetTextarea_0" role="textbox" aria-label="What's happening?"></div>
    <button data-testid="tweetButtonInline">Post</button>`);
  assert(masonry.isComposeCell(composer), 'the composer cell is not recognized');
  assert(!masonry.isComposeCell(plainPost), 'a normal post is treated as the composer');
  const textOnly = cell(`<article role="article"><div data-testid="tweetText">What's happening? Post</div>
    <button>Post</button></article>`);
  assert(!masonry.isComposeCell(textOnly), 'a text-only post with a Post button is treated as the composer');
  const dialog = cell('<div role="dialog"><div data-testid="tweetTextarea_0"></div></div>');
  assert(!masonry.isComposeCell(dialog), 'the compose modal is treated as a feed cell');
  return 'composer / post / modal classified';
});

check('a hidden composer leaves no band and no hole, and the posts move up', () => {
  const composer = cell(`<div data-testid="tweetTextarea_0" role="textbox" aria-label="What's happening?"></div>`);
  assert(masonry.isComposeCell(composer), 'the composer cell is not recognized');
  const posts = [
    { key: 'post:1', height: 100 }, { key: 'post:2', height: 250 },
    { key: 'post:3', height: 80 }, { key: 'post:4', height: 90 },
  ];
  const withCell = place([{ key: 'cell:compose', height: 0, fullRow: true }, ...posts]);
  const without = place(posts);
  const band = withCell.positions[0];
  assert(band.top === 0 && band.width === WIDTH, 'the composer band is not a zero-height full-row at the top');
  assert(same(withCell.positions.slice(1), without.positions), 'the posts moved when the composer cell was hidden');
  assert(withCell.height === without.height, 'the composer added feed height');
  const holes = detectGaps(withCell, GAP + 1);
  assert(holes.length === 0, `the composer left a hole: ${JSON.stringify(holes)}`);
  return `${show(withCell)} same as without the cell`;
});

check('the composer stays while a post is being written', () => {
  const draft = cell(`<div data-testid="tweetTextarea_0" role="textbox" aria-label="What's happening?">Half a draft</div>`);
  assert(!masonry.isComposeCell(draft), 'a draft in the composer is hidden');
  const empty = cell(`<div data-testid="tweetTextarea_0" role="textbox" aria-label="What's happening?"></div>`);
  assert(masonry.isComposeCell(empty), 'the empty composer cell is kept');
  return 'draft kept, empty cell hidden';
});

check('a quoting post and the post it quotes pack as one unit', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100 },
    { key: 'post:2', height: 250, quotes: '3' },
    { key: 'post:3', height: 80 },
    { key: 'post:4', height: 90 },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, false, COLUMNS);
  state.update(items, WIDTH, COLUMNS);
  const layout = state.update(items, WIDTH, COLUMNS);
  assert(layout.columns[1] === layout.columns[2],
    `quoted pair split across columns ${layout.columns}`);
  assert(layout.positions[2].top === layout.positions[1].top + 250 + GAP,
    `quoted post is not directly below its quoting post: ${JSON.stringify(layout.positions)}`);
  const holes = detectGaps(layout, GAP + 1);
  assert(holes.length === 0, `quote unit left a hole: ${JSON.stringify(holes)}`);
  return show(layout);
});

check('a reply packs with the post it replies to', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100, author: 'thesammykins' },
    { key: 'post:9', height: 300 },
    { key: 'post:2', height: 250, repliesToHandle: 'thesammykins' },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, false, COLUMNS);
  state.update(items, WIDTH, COLUMNS);
  const layout = state.update(items, WIDTH, COLUMNS);
  assert(layout.columns[0] === layout.columns[2],
    `reply split from its parent across columns ${layout.columns}`);
  assert(layout.positions[2].top === layout.positions[0].top + 100 + GAP,
    `reply is not directly below its parent: ${JSON.stringify(layout.positions)}`);
  const holes = detectGaps(layout, GAP + 1);
  assert(holes.length === 0, `reply unit left a hole: ${JSON.stringify(holes)}`);
  return show(layout);
});

check('a reply thread segment packs as one unit', () => {
  const state = masonry.createMasonryLayout();
  const items = [
    { key: 'post:1', height: 100, thread: true, threadStart: true },
    { key: 'post:2', height: 250, thread: true },
    { key: 'post:3', height: 80, thread: true, threadEnd: true },
    { key: 'post:4', height: 90 },
  ];
  for (const item of items) state.measure(item.key, item.height, WIDTH, false, COLUMNS);
  state.update(items, WIDTH, COLUMNS);
  const layout = state.update(items, WIDTH, COLUMNS);
  assert(layout.columns[0] === layout.columns[1] && layout.columns[1] === layout.columns[2],
    `thread segment split across columns ${layout.columns}`);
  assert(layout.positions[2].top === layout.positions[1].top + 250 + GAP,
    `thread members are not stacked: ${JSON.stringify(layout.positions)}`);
  const holes = detectGaps(layout, GAP + 1);
  assert(holes.length === 0, `thread segment left a hole: ${JSON.stringify(holes)}`);
  return show(layout);
});

check('cell identity survives the round that produced it', () => {
  assert(typeof masonry.createCellIdentities === 'function',
    'createCellIdentities is missing — each round mints a fresh Symbol for unmatched cells');
  const ids = masonry.createCellIdentities();
  const node = document.createElement('div');
  const first = ids.keyFor(node, '');
  const second = ids.keyFor(node, '');
  assert(first === second, `the same node got ${first} then ${second}`);
  const other = document.createElement('div');
  assert(ids.keyFor(other, '') !== first, 'two different nodes share one identity');
  assert(ids.keyFor(node, '999') !== first, 'a node recycled for another post kept the old identity');
  return `${first} stable, re-minted only when the node is recycled`;
});

for (const result of results) {
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.name}`);
  if (result.detail) console.log(`     ${result.detail}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;

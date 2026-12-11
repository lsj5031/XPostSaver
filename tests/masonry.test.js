import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { composeCells, conversationThread, createCellIdentities, createMasonryLayout, isComposeCell, inlineComposerSection, isPromotedCell, isSuggestionCell, masonryColumnCount, masonryEntry, matchMasonryCells, masonryPositions, masonryWindow, outerPosts, postAuthorHandle, quotedStatusId, replyParentHandle, suggestionRun } from '../src/masonry.js';

describe('standalone masonry', () => {
  it('keeps the Auto width thresholds and caps only when a limit is selected', () => {
    expect([651, 652, 983, 984, 2560].map((width) => masonryColumnCount(width))).toEqual([1, 2, 2, 3, 7]);
    expect([651, 652, 983, 984, 2560].map((width) => masonryColumnCount(width, 2))).toEqual([1, 2, 2, 2, 2]);
    expect(masonryColumnCount(2560, 6)).toBe(6);
  });
  it('packs unequal heights into the shortest column with no empty row cells', () => {
    const result = masonryPositions([100, 250, 80, 90], 2, 652);
    expect(result.positions).toEqual([
      { top: 0, left: 0, width: 320 }, { top: 0, left: 332, width: 320 },
      { top: 112, left: 0, width: 320 }, { top: 204, left: 0, width: 320 },
    ]);
    expect(result.height).toBe(306);
  });
  it('counts top-level posts, not nested quotes or wrapper markers', () => {
    const dom = new JSDOM(`<main><div data-testid="tweet"><article role="article"><article role="article">quote</article></article></div><article role="article">second</article></main>`);
    expect(outerPosts(dom.window.document.querySelector('main'))).toHaveLength(2);
    expect(outerPosts(dom.window.document.querySelector('main'), 1)).toHaveLength(1);
  });
  it('does not level columns for a zero-height barrier', () => {
    const result = masonryPositions([100, 250, 0, 90], 2, 652, 12, new Set([2]));
    expect(result.positions[2]).toEqual({ top: 262, left: 0, width: 652 });
    // No leveling: the next card packs at its own column's bottom (100+12),
    // not at the invisible band's edge 262, which left a blank in column 0.
    expect(result.positions[3]).toEqual({ top: 112, left: 0, width: 320 });
  });
  it('puts loading rows after all columns without allocating blank grid cells', () => {
    const result = masonryPositions([100, 250, 0, 30, 90], 2, 652, 12, new Set([2, 3]));
    expect(result.positions[2]).toEqual({ top:262, left:0, width:652 });
    expect(result.positions[3]).toEqual({ top:262, left:0, width:652 });
    expect(result.positions[4]).toEqual({ top:304, left:0, width:320 });
  });
});

describe('layout cell identity', () => {
  it('gives a DOM cell one key that survives rounds and recycling', () => {
    const dom = new JSDOM('<div id="a"></div><div id="b"></div>');
    const { document } = dom.window;
    const a = document.getElementById('a'), b = document.getElementById('b');
    const ids = createCellIdentities();
    const first = ids.keyFor(a, '');
    expect(ids.keyFor(a, '')).toBe(first);
    expect(ids.peek(a)).toBe(first);
    expect(ids.keyFor(b, '')).not.toBe(first);
    // X reuses a wrapper for another post; the old measurement must not follow it.
    expect(ids.keyFor(a, '999')).not.toBe(first);
    expect(ids.keyFor(a, '999')).toBe(ids.keyFor(a, '999'));
  });
  it('recognizes promoted cards by their own markers, not by a missing article', () => {
    const dom = new JSDOM(`<div id="ad"><article role="article">
      <div data-testid="User-Name"><span>Brand</span><span>Promoted</span></div></article></div>
      <div id="plain"><article role="article">
      <div data-testid="User-Name"><span>Person</span><span>@person</span></div>
      <div data-testid="tweetText">they promoted a new album</div></article></div>
      <div id="wrapped" data-testid="placementTracking"></div>
      <div id="loader"><div role="progressbar"></div></div>`);
    const { document } = dom.window;
    expect(isPromotedCell(document.getElementById('ad'))).toBe(true);
    expect(isPromotedCell(document.getElementById('plain'))).toBe(false);
    expect(isPromotedCell(document.getElementById('wrapped'))).toBe(true);
    expect(isPromotedCell(document.getElementById('loader'))).toBe(false);
  });
});

describe('who to follow module', () => {
  function cells(html) {
    const dom = new JSDOM(html);
    const nodes = [...dom.window.document.body.children];
    return { dom, nodes, entries: nodes.map((node) => ({ node, post: !!node.querySelector('article') })) };
  }
  it('recognizes the module by its own label, not by the word in a post', () => {
    const { nodes } = cells(`<div id="heading"><h2 role="heading"><span>Who to follow</span></h2></div>
      <div id="labelled" aria-label="Who to follow"></div>
      <div id="marked" data-testid="whoToFollow"></div>
      <div id="trends"><h2 role="heading"><span>Trending</span></h2></div>
      <div id="post"><article role="article"><div data-testid="tweetText">Who to follow is a good question</div></article></div>`);
    expect(nodes.map(isSuggestionCell)).toEqual([true, true, true, false, false]);
  });
  it('hides the heading, its rows and its footer, and stops at the next post', () => {
    const first = cells(`<div id="heading"><h2 role="heading"><span>Who to follow</span></h2></div>
      <div id="a" data-testid="UserCell">A</div>
      <div id="b" data-testid="UserCell">B</div>
      <div id="more"><a href="/i/connect_people">Show more</a></div>
      <div id="post"><article role="article">next</article></div>
      <div id="other">Trending now</div>`);
    expect([...suggestionRun(first.entries)].map((node) => node.id)).toEqual(['heading', 'a', 'b', 'more']);
    // A re-render brings a new module: the same scan still removes it.
    const again = cells(`<div id="heading"><h2 role="heading"><span>Who to follow</span></h2></div>
      <div id="a" data-testid="UserCell">A</div>`);
    expect([...suggestionRun(again.entries)].map((node) => node.id)).toEqual(['heading', 'a']);
    expect(suggestionRun([]).size).toBe(0);
  });
  it('reserves no band and leaves no hole where the module was', () => {
    const result = masonryPositions([100, 250, 0, 90], 2, 652, 12, new Set([2]));
    expect(result.positions[2]).toEqual({ top:262, left:0, width:652 });
    expect(result.positions[3]).toEqual({ top:112, left:0, width:320 });
  });
  it('hides rows whose heading has left the bridge window', () => {
    // Fast scroll: the viewport unmounts the heading cell, the rows stay.
    const rows = cells(`<div id="a" data-testid="UserCell">A</div>
      <div id="spacer"></div>
      <div id="b" data-testid="UserCell">B</div>
      <div id="post"><article role="article">next</article></div>
      <div id="c" data-testid="UserCell">C</div>
      <div id="loader"><div role="progressbar" aria-label="Loading"></div></div>`);
    expect([...suggestionRun(rows.entries)].map((node) => node.id)).toEqual(['a', 'spacer', 'b', 'c']);
    // A lone inert cell starts no run, and a loading row never joins one.
    const quiet = cells(`<div id="empty"></div>
      <div id="loader"><div role="progressbar"></div></div>`);
    expect(suggestionRun(quiet.entries).size).toBe(0);
  });
  it('steps over an inert cell inside the module instead of ending at it', () => {
    const mid = cells(`<div id="heading"><h2 role="heading"><span>Who to follow</span></h2></div>
      <div id="a" data-testid="UserCell">A</div>
      <div id="divider"><hr></div>
      <div id="b" data-testid="UserCell">B</div>
      <div id="more"><a href="/i/connect_people">Show more</a></div>
      <div id="post"><article role="article">next</article></div>`);
    expect([...suggestionRun(mid.entries)].map((node) => node.id).sort())
      .toEqual(['a', 'b', 'divider', 'heading', 'more']);
  });
  it('does not let a zero-height skipped band level the columns', () => {
    const banded = masonryPositions([100, 250, 0, 90], 2, 652, 12, new Set([2]), [], new Set([2]));
    expect(banded.positions[3]).toEqual({ top:112, left:0, width:320 });
    const state = createMasonryLayout();
    const items = [
      { key:'post:1', height:100 }, { key:'post:2', height:250 }, { key:'post:3', height:80 },
      { key:'cell:module', height:0, fullRow:true }, { key:'post:4', height:90 },
    ];
    for (const item of items) state.measure(item.key, item.height, 1000, Boolean(item.fullRow), 3);
    state.update(items, 1000, 3);
    // A module cell that drops out of view must not open a packed run.
    state.startRun('cell:module');
    const after = state.update(items, 1000, 3);
    expect(after.positions[4].top).toBe(92);
  });
  it('recognizes the module in other interface languages', () => {
    const { nodes } = cells(`<div id="es"><h2 role="heading"><span>A quién seguir</span></h2></div>
      <div id="es-more"><a href="/i/connect_people">Mostrar más</a></div>
      <div id="pt"><h2 role="heading"><span>Quem seguir</span></h2></div>
      <div id="fr"><h2 role="heading"><span>Qui suivre</span></h2></div>
      <div id="post"><article role="article"><div data-testid="tweetText">A quién seguir en Madrid</div></article></div>`);
    expect(nodes.map(isSuggestionCell)).toEqual([true, false, true, true, false]);
    // The footer is a module row, not a heading.
    expect([...suggestionRun([{ node:nodes[1], post:false }])].map((node) => node.id)).toEqual(['es-more']);
  });
});

describe('inline composer cell', () => {
  const composer = (text = '') => `<div id="compose">
      <div data-testid="tweetTextarea_0" role="textbox" aria-label="What's happening?">${text}</div>
      <button data-testid="tweetButtonInline">Post</button></div>`;
  function nodes(html) {
    const dom = new JSDOM(html);
    return [...dom.window.document.body.children];
  }
  it('hides the composer cell and never a post next to it', () => {
    const [own, post, quoted, dialog, reply] = nodes(`
      ${composer()}
      <div id="post"><article role="article"><div data-testid="tweetText">Only text. Post</div></article></div>
      <div id="quoted"><article role="article"><div data-testid="quoteTweet">
        <article role="article"><div data-testid="tweetTextarea_0"></div></article></div></article></div>
      <div id="dialog" role="dialog"><div data-testid="tweetTextarea_0" aria-label="What's happening?"></div></div>
      <div id="reply"><article role="article"><div data-testid="tweetTextarea_0" aria-label="Post your reply"></div></article></div>`);
    expect([own, post, quoted, dialog, reply].map(isComposeCell)).toEqual([true, false, false, false, false]);
    expect([...composeCells([own, post, quoted, dialog, reply])]).toEqual([own]);
  });
  it('finds the composer section above the timeline list, outside the container', () => {
    const fixture = (text = '') => `<main data-testid="primaryColumn"><div>
      <header><div role="tablist"><div role="tab">For you</div></div></header>
      <section id="composer"><div><span>avatar</span><div><div data-testid="tweetTextarea_0" role="textbox" contenteditable="true">${text}</div><button data-testid="tweetButtonInline">Post</button></div></div></section>
      <div id="timeline"><article></article><article></article></div>
    </div></main>`;
    const [root] = nodes(fixture());
    const section = inlineComposerSection(root, root.querySelector('#timeline'));
    expect(section.id).toBe('composer');
    expect(isComposeCell(section)).toBe(true);
    const [draftRoot] = nodes(fixture('Half a draft'));
    const draftSection = inlineComposerSection(draftRoot, draftRoot.querySelector('#timeline'));
    expect(draftSection.id).toBe('composer');
    expect(isComposeCell(draftSection)).toBe(false);
  });
  it('climbs past the tabless carousel tablist inside the composer toolbar', () => {
    // X renders every media carousel as a role="tablist" ScrollSnap-List that
    // owns no tabs; the live home composer's toolbar holds an empty one, and
    // stopping the climb there hid only the textbox wrapper while the avatar
    // and toolbar row stayed on screen.
    const [root] = nodes(`<main data-testid="primaryColumn"><div>
      <header><div role="tablist"><div role="tab">For you</div></div></header>
      <section id="composer"><div>
        <div><div data-testid="tweetTextarea_0" role="textbox" contenteditable="true"></div></div>
        <div data-testid="toolBar"><div role="tablist" data-testid="ScrollSnap-List"></div><button data-testid="tweetButtonInline">Post</button></div>
      </div></section>
      <div id="timeline"><article></article></div>
    </div></main>`);
    const section = inlineComposerSection(root, root.querySelector('#timeline'));
    expect(section.id).toBe('composer');
  });
  it('still stops at an ancestor that holds the tabs navigation', () => {
    const [root] = nodes(`<main data-testid="primaryColumn"><div>
      <div id="tabs-host"><div role="tablist"><div role="tab">For you</div></div></div>
      <section id="composer"><div data-testid="tweetTextarea_0" role="textbox" contenteditable="true"></div></section>
    </div></main>`);
    const section = inlineComposerSection(root, null);
    expect(section.id).toBe('composer');
    expect(section.contains(root.querySelector('[role="tablist"]'))).toBe(false);
  });
  it('hides an empty composer that still shows its toolbar and empty media shelf', () => {
    const [bare] = nodes(`<div><div data-testid="tweetTextarea_0" role="textbox"></div><button data-testid="tweetButtonInline">Post</button><button data-testid="composePoll" aria-label="Add poll"></button><div data-testid="attachments"></div></div>`);
    expect(isComposeCell(bare)).toBe(true);
  });
  it('keeps the composer while a post is being written or focused', () => {
    const [draft, focused, empty] = nodes(`
      ${composer('Half a draft')}
      ${composer()}
      ${composer()}`);
    expect(isComposeCell(draft)).toBe(false);
    const [area, emoji] = nodes(`
      <div><textarea aria-label="What's happening?"></textarea></div>
      <div><div data-testid="tweetTextarea_0" role="textbox" contenteditable="true"><img alt="😀"></div></div>`);
    // A real textarea draft lives in `.value`, not in its child text.
    area.querySelector('textarea').value = 'Half a draft';
    expect(isComposeCell(area)).toBe(false);
    expect(isComposeCell(emoji)).toBe(false);
    const [media, poll] = nodes(`
      <div data-testid="tweetTextarea_0" role="textbox"><div data-testid="attachments"><img alt=""></div></div>
      <div data-testid="tweetTextarea_0" role="textbox"><div data-testid="poll"></div></div>`);
    expect(isComposeCell(media)).toBe(false);
    expect(isComposeCell(poll)).toBe(false);
    const box = focused.querySelector('[data-testid="tweetTextarea_0"]');
    box.setAttribute('tabindex', '0');
    box.focus();
    expect(focused.ownerDocument.activeElement).toBe(box);
    expect(isComposeCell(focused)).toBe(false);
    expect(isComposeCell(empty)).toBe(true);
  });
  it('recognizes the composer by its own label when the testids are gone', () => {
    const [redesign, post] = nodes(`<div id="redesign"><textarea aria-label="What's happening?"></textarea></div>
      <div id="post"><article role="article"><div data-testid="tweetText">What's happening?</div></article></div>`);
    expect(isComposeCell(redesign)).toBe(true);
    expect(isComposeCell(post)).toBe(false);
  });
  it('leaves no band and no hole, and the posts move up', () => {
    const posts = [100, 250, 80, 90];
    const withCell = masonryPositions([0, ...posts], 2, 652, 12, new Set([0]));
    const without = masonryPositions(posts, 2, 652, 12);
    // The band paints nothing and starts at the top with zero height.
    expect(withCell.positions[0]).toEqual({ top:0, left:0, width:652 });
    // Every post below keeps the place it had without the cell, one level up.
    expect(withCell.positions.slice(1)).toEqual(without.positions);
    expect(withCell.height).toBe(without.height);
  });
});

describe('quote grouping', () => {
  const hrefPermalink = (el) => el.querySelector?.('a[href*="/status/"]')?.getAttribute('href') ?? null;
  it('reads the quoted id from an embedded tweet and ignores plain posts', () => {
    const dom = new JSDOM(`<article id="q"><a href="/person/status/111"><time></time></a>
      <div data-testid="embeddedTweet"><article><a href="/quoted/status/222"><time></time></a><div data-testid="tweetText">quoted</div></article></div></article>
      <article id="plain"><a href="/person/status/333"><time></time></a><div data-testid="tweetText">plain</div></article>`);
    const doc = dom.window.document;
    expect(quotedStatusId(doc.getElementById('q'), '111', hrefPermalink)).toBe('222');
    expect(quotedStatusId(doc.getElementById('plain'), '333', hrefPermalink)).toBeNull();
    expect(quotedStatusId(doc.getElementById('q'), '', hrefPermalink)).toBeNull();
  });
  it('reads a condensed quote card without a nested article', () => {
    const dom = new JSDOM(`<article id="q"><a href="/person/status/111"><time></time></a>
      <div data-testid="testCondensedMedia"><a href="/quoted/status/444"></a><div data-testid="tweetText">quoted</div></div></article>`);
    expect(quotedStatusId(dom.window.document.getElementById('q'), '111', hrefPermalink)).toBe('444');
  });
  it('packs linked posts as one unit in a single column', () => {
    const result = masonryPositions([100, 250, 80, 90], 2, 652, 12, new Set(), [], new Set(), [[1, 2]]);
    expect(result.columns).toEqual([0, 1, 1, 0]);
    expect(result.positions[2]).toEqual({ top: 262, left: 332, width: 320 });
  });
  it('keeps a quoting post and its quoted post adjacent through the layout', () => {
    const state = createMasonryLayout();
    const items = [
      { key:'post:1', height:100 }, { key:'post:2', height:250, quotes:'3' },
      { key:'post:3', height:80 }, { key:'post:4', height:90 },
    ];
    for (const item of items) state.measure(item.key, item.height, 652, false);
    state.update(items, 652);
    const layout = state.update(items, 652);
    expect(layout.columns).toEqual([0, 1, 1, 0]);
    expect(layout.positions[2].top).toBe(layout.positions[1].top + 250 + 12);
  });
  it('reads the author handle and reply parent from a reply card', () => {
    const dom = new JSDOM(`<article id="r"><div><span>Replying to </span><a href="/thesammykins">@thesammykins</a></div>
      <div data-testid="User-Name"><span>Quinn Slack</span><a href="/sqs">@sqs</a></div>
      <a href="/sqs/status/555"><time></time></a></article>`);
    const post = dom.window.document.getElementById('r');
    expect(postAuthorHandle(post, '555')).toBe('sqs');
    expect(replyParentHandle(post, '555')).toBe('thesammykins');
  });
  it('reads reply and conversation linkage from native entries', () => {
    expect(masonryEntry({ id:'2', in_reply_to_status_id_str:'1', conversation_id_str:'1' }))
      .toMatchObject({ key:'post:2', repliesTo:'1', conversation:'1' });
    expect(masonryEntry({ id:'2', in_reply_to_status_id_str:'nope' }).repliesTo).toBeUndefined();
    expect(masonryEntry({ id:'2', inReplyToStatusId:'2' }).repliesTo).toBeUndefined();
  });
  it('keeps a reply with its parent through the layout', () => {
    const state = createMasonryLayout();
    const items = [
      { key:'post:1', height:100, author:'thesammykins' },
      { key:'post:9', height:300 },
      { key:'post:2', height:250, repliesToHandle:'thesammykins' },
      { key:'post:4', height:90 },
    ];
    for (const item of items) state.measure(item.key, item.height, 652, false);
    state.update(items, 652);
    const layout = state.update(items, 652);
    expect(layout.columns).toEqual([0, 1, 0, 1]);
    expect(layout.positions[2].top).toBe(layout.positions[0].top + 100 + 12);
  });
  it('keeps a whole conversation together through the layout', () => {
    const state = createMasonryLayout();
    const items = [
      { key:'post:1', height:100, conversation:'9' },
      { key:'post:9', height:300 },
      { key:'post:2', height:250, conversation:'9' },
      { key:'post:3', height:80, conversation:'9' },
    ];
    for (const item of items) state.measure(item.key, item.height, 652, false);
    state.update(items, 652);
    const layout = state.update(items, 652);
    expect(layout.columns).toEqual([0, 1, 0, 0]);
    expect(layout.positions[3].top).toBe(layout.positions[2].top + 250 + 12);
  });
  it('reads the thread segment flags from the cell react props', () => {
    const dom = new JSDOM('<article id="start"></article><article id="plain"></article>');
    const doc = dom.window.document;
    const start = doc.getElementById('start');
    start['__reactProps$test'] = { children:{ props:{ children:{ props:{
      entry:{ conversationPosition:{ isStart:true, isEnd:false, position:'descendant' } } } } } } };
    expect(conversationThread(start, '111')).toEqual({ start:true, end:false });
    expect(conversationThread(doc.getElementById('plain'), '222')).toBeNull();
    // Segment flags change when a reply arrives; a re-render replaces the
    // props object, which must invalidate the cached flags.
    start['__reactProps$test'] = { children:{ props:{ children:{ props:{
      entry:{ conversationPosition:{ isStart:false, isEnd:true, position:'descendant' } } } } } } };
    expect(conversationThread(start, '111')).toEqual({ start:false, end:true });
  });
  it('reads thread flags from native entries', () => {
    const entry = masonryEntry({ id:'2', conversationPosition:{ isStart:false, isEnd:true, position:'descendant' } });
    expect(entry).toMatchObject({ key:'post:2', thread:true, threadEnd:true });
    expect(entry.threadStart).toBeUndefined();
  });
  it('keeps a whole reply thread segment together through the layout', () => {
    const state = createMasonryLayout();
    const items = [
      { key:'post:1', height:100, thread:true, threadStart:true },
      { key:'post:2', height:250, thread:true },
      { key:'post:3', height:80, thread:true, threadEnd:true },
      { key:'post:4', height:90 },
    ];
    for (const item of items) state.measure(item.key, item.height, 652, false);
    state.update(items, 652);
    const layout = state.update(items, 652);
    expect(layout.columns).toEqual([0, 0, 0, 1]);
    expect(layout.positions[1].top).toBe(112);
    expect(layout.positions[2].top).toBe(374);
  });
  it('packs normally when the quoted post is not loaded', () => {
    const state = createMasonryLayout();
    const items = [{ key:'post:2', height:250, quotes:'999' }, { key:'post:1', height:100 }];
    for (const item of items) state.measure(item.key, item.height, 652, false);
    state.update(items, 652);
    const layout = state.update(items, 652);
    expect(layout.columns).toEqual([0, 1]);
    expect(layout.positions[1]).toEqual({ top: 0, left: 332, width: 320 });
  });
});

describe('identity-stable masonry placement', () => {
  const items = () => [
    { key:'a', height:100 }, { key:'b', height:250 }, { key:'c', height:80 }, { key:'d', height:90 },
  ];
  function measured(entries, width = 652) {
    const state = createMasonryLayout();
    for (const item of entries) state.measure(item.key, item.height, width, false);
    return state;
  }
  it('commits shortest columns once, moving only downstream y after delayed growth', () => {
    const entries = items(), state = measured(entries);
    const before = state.update(entries, 652);
    expect(before.columns).toEqual([0, 1, 0, 0]);
    state.measure('a', 300, 652, false);
    const after = state.update(entries, 652);
    expect(after.positions).toEqual([
      { top:0, left:0, width:320 }, { top:0, left:332, width:320 },
      { top:312, left:0, width:320 }, { top:404, left:0, width:320 },
    ]);
    expect(after.height).toBe(506);
    expect(after.columns).toEqual(before.columns);
    state.measure('e', 70, 652, false);
    const appended = state.update([...entries, { key:'e', height:70 }], 652);
    expect(appended.positions[4]).toEqual({ top:262, left:332, width:320 });
  });
  it('uses keys across new objects, reorder, insertion and removal, not recycled indexes', () => {
    const entries = items(), state = measured(entries);
    state.update(entries, 652);
    const reordered = [entries[3], entries[1], entries[0], entries[2]].map((item) => ({ ...item }));
    expect(state.update(reordered, 652).columns).toEqual([0, 1, 0, 0]);
    state.measure('new', 40, 652, false);
    const inserted = state.update([{ key:'new', height:40 }, ...reordered], 652);
    expect(inserted.columns.slice(1)).toEqual([0, 1, 0, 0]);
    const removed = state.update(reordered.filter((item) => item.key !== 'b'), 652);
    expect(removed.columns).toEqual([0, 0, 0]);
    expect(state.size()).toEqual({ placements:3, measurements:3 });
  });
  it('preserves column number on same-count widths, resets only when count changes', () => {
    const entries = items(), state = measured(entries);
    state.update(entries, 652);
    state.measure('a', 300, 652, false);
    expect(state.update(entries, 700).columns).toEqual([0, 1, 0, 0]);
    // Three columns legitimately reassign the fourth card to the shortest third column.
    expect(state.update(entries, 1000).columns).toEqual([0, 1, 2, 2]);
    expect(createMasonryLayout().update(entries, 652).columns).toEqual([0, 1, 0, 0]);
  });
  it('carries a cell measurement onto the post identity when a permalink arrives late', () => {
    const state = createMasonryLayout();
    state.measure('cell:1', 240, 652, false);
    state.update([{ key:'cell:1', height:320 }], 652);
    expect(state.aliasKey('cell:1', 'post:42')).toBe(true);
    const resolved = state.update([{ key:'post:42', height:320 }], 652);
    expect(resolved.heights).toEqual([240]);
    expect(state.hasMeasurement('post:42')).toBe(true);
    // An existing entry under the new key is never overwritten.
    state.measure('cell:1', 111, 652, false);
    expect(state.aliasKey('cell:1', 'post:42')).toBe(false);
    expect(state.update([{ key:'post:42', height:320 }], 652).heights).toEqual([240]);
  });
  it('accumulates columns cleared across updates for the probe to diff', () => {
    const entries = items(), state = measured(entries);
    state.update(entries, 652);
    state.update(entries, 652);
    // Any update may be the first to see a new column count (the bridge
    // refresh path as well as apply()'s provisional/final pair), so the
    // counter is cumulative and the probe diffs it between passes.
    expect(state.update(entries, 1000).cleared).toBe(4);
    expect(state.update(entries, 1000).cleared).toBe(4);
    expect(state.update(entries, 652).cleared).toBe(8);
  });
  it('reflows at the same feed width and remeasures cards, but not full-width rows', () => {
    const entries = [...items(), { key:'loader', fullRow:true }], state = measured(entries);
    state.update(entries, 1000);
    state.measure('a', 160, 1000, false);
    state.measure('loader', 20, 1000, true);
    expect(state.hasMeasurement('a')).toBe(true);
    const capped = state.update(entries, 1000, 1);
    expect(capped.columns).toEqual([0, 0, 0, 0]);
    expect(capped.positions[1]).toEqual({ top:172, left:0, width:1000 });
    expect(state.hasMeasurement('a')).toBe(false);
    expect(state.hasMeasurement('loader')).toBe(true);
    state.measure('a', 120, 1000, false, 1);
    expect(state.hasMeasurement('a')).toBe(true);
    expect(state.update(entries, 1000, 1).positions[1].top).toBe(132);
    expect(state.update(entries, 1000).positions[2]).toEqual({ top:0, left:674.6666666666666, width:325.3333333333333 });
    expect(state.hasMeasurement('a')).toBe(false);
  });
  it('does not commit unrendered predictions or transfer a removed key to its replacement', () => {
    const entries = items(), state = createMasonryLayout();
    state.update(entries, 652);
    state.measure('a', 300, 652, false);
    state.measure('b', 250, 652, false);
    state.measure('c', 80, 652, false);
    state.measure('d', 90, 652, false);
    expect(state.update(entries, 652).columns).toEqual([0, 1, 1, 0]);
    // c's old slot now has a different identity and must use the current shortest column.
    state.measure('a', 100, 652, false);
    state.measure('replacement', 80, 652, false);
    const replacement = entries.map((item) => item.key === 'c' ? { ...item, key:'replacement' } : item);
    expect(state.update(replacement, 652).columns).toEqual([0, 1, 0, 0]);
  });
  it('keeps full-width loading barriers, including zero-height rows, without overlapping posts', () => {
    const entries = [...items(), { key:'loader', height:30 }, { key:'e', height:60 }];
    const state = measured(entries);
    state.measure('loader', 30, 652, true);
    let result = state.update(entries, 652);
    expect(result.positions[4]).toEqual({ top:306, left:0, width:652 });
    expect(result.positions[5].top).toBe(348);
    state.measure('loader', 0, 652, true);
    result = state.update(entries, 652);
    expect(result.positions[4]).toEqual({ top:306, left:0, width:652 });
    expect(result.positions[5].top).toBe(306);
  });
  it('bounds measurement history and prunes placements to the loaded list without losing committed columns', () => {
    const state = measured(items()), entries = items();
    const first = state.update(entries, 652);
    for (let i = 0; i < 2500; i++) {
      entries.push({ key:`extra-${i}`, height:100 });
      state.measure(`extra-${i}`, 100, 652, false);
    }
    expect(state.update(entries, 652).columns.slice(0, 4)).toEqual(first.columns);
    expect(state.size()).toEqual({ placements:2504, measurements:2000 });
    state.update(entries.slice(0, 4), 652);
    expect(state.size()).toEqual({ placements:4, measurements:0 });
  });
  it('parses flat and native-wrapped stable identities, rejecting missing identifiers', () => {
    expect(masonryEntry({ id:12, top:900, height:0 })).toMatchObject({ key:'post:12', post:'12', height:320 });
    expect(masonryEntry({ item:{ id:'tweet-12' }, position:900, height:120 })).toMatchObject({ key:'post:12', post:'12', height:120 });
    expect(masonryEntry({ item:{ entryId:'cursor-bottom' }, height:40 })).toMatchObject({ key:'entry:cursor-bottom', post:undefined });
    expect(masonryEntry({ position:1, height:200 })).toBeNull();
    expect(masonryEntry({ id:'' })).toBeNull();
    expect(masonryEntry({ id:NaN })).toBeNull();
    expect(masonryEntry({ id:'tweet-12', position:{ top:100 } })).toMatchObject({ key:'post:12', post:'12' });
  });
  it('retains resolved loaded-list geometry after measurement LRU eviction without restarting prefix resolution', () => {
    const state = createMasonryLayout();
    const entries = Array.from({ length:2200 }, (_, i) => ({ key:`slot-${i}`, height:600 }));
    state.update(entries, 1374);
    entries.forEach((item) => state.measure(item.key, 200, 1374, false));
    const measured = state.update(entries, 1374);
    expect(state.size()).toEqual({ placements:2200, measurements:2000 });
    expect(state.hasMeasurement(entries[0].key)).toBe(false);
    // The first 200 never committed a measurement before eviction. Once a
    // bounded window commits, its physical geometry survives cache eviction.
    const prefix = createMasonryLayout();
    prefix.update(entries, 1374);
    for (let start = 0; start < entries.length; start += 100) {
      entries.slice(start, start + 100).forEach((item) => prefix.measure(item.key, 200, 1374, false));
      prefix.update(entries, 1374);
    }
    expect(prefix.hasMeasurement(entries[0].key)).toBe(true);
    expect(prefix.update(entries, 1374).heights.every((height) => height === 200)).toBe(true);
    expect(measured.heights.slice(200).every((height) => height === 200)).toBe(true);
  });
  it('recognizes wrapper and primitive list keys without treating coordinates as identity', () => {
    expect(masonryEntry({ item:{ renderData:true }, entryId:'tweet-12', position:{ top:100, bottom:200 } }))
      .toMatchObject({ key:'post:12', post:'12' });
    expect(masonryEntry({ item:'tweet-12', position:{ top:100 } })).toMatchObject({ key:'post:12', post:'12' });
    expect(masonryEntry({ item:{ id:'', entryId:'tweet-12' }, position:null })).toMatchObject({ key:'post:12', post:'12' });
    expect(masonryEntry({ item:{ renderData:true }, position:{ top:100 } })).toBeNull();
    expect(masonryEntry({ itemId:'timeline-row-12', offset:900, visible:false, height:600 }))
      .toMatchObject({ key:'entry:timeline-row-12', post:undefined, height:600 });
  });
  it('translates a disconnected measured run without shearing its columns as its prefix resolves', () => {
    const state = createMasonryLayout();
    const entries = ['u', 'v', 'a', 'b', 'c', 'd'].map((key) => ({ key, height:600 }));
    state.update(entries, 652);
    state.startRun('a');
    for (const [i, item] of entries.slice(2).entries()) state.measure(item.key, 100 + 30 * i, 652, false);
    const before = state.update(entries, 652);
    state.measure('u', 60, 652, false);
    state.measure('v', 200, 652, false);
    const after = state.update(entries, 652);
    expect(after.positions[0].top).toBe(0);
    for (let i = 2; i < entries.length; i++) {
      expect(after.positions[i].left).toBe(before.positions[i].left);
      expect(after.positions[i].top - before.positions[i].top).toBe(-400);
    }
    expect(state.hasMeasurement('a')).toBe(true);
    state.update(entries, 690);
    expect(state.hasMeasurement('a')).toBe(false);
  });
  it('covers nonmonotonic per-column positions with a bounded contiguous native window', () => {
    const layout = { positions:[{ top:1000 }, { top:0 }, { top:1100 }, { top:100 }], heights:[200, 200, 200, 200] };
    expect(masonryWindow(layout, 1000, 200)).toEqual({ start:0, end:4 });
    expect(masonryWindow({ positions:[], heights:[] }, 0, 900)).toEqual({ start:0, end:0 });
    const extreme = { positions:Array.from({ length:150 }, () => ({ top:0 })), heights:Array(150).fill(2000) };
    expect(masonryWindow(extreme, 1000, 900)).toBeNull();
  });
  it('separates explicit post IDs from list/promoted keys without guessing suffix IDs', () => {
    expect(masonryEntry({ item:{ id:'promoted-tweet-12-ad' }, entryId:'tweet-12' }))
      .toMatchObject({ key:'post:12', post:'12' });
    expect(masonryEntry({ item:{ id:'list-row-12', entryId:'tweet-12' } }))
      .toMatchObject({ key:'post:12', post:'12' });
    expect(masonryEntry({ item:{ id:'tweet-99' }, entryId:'tweet-12' })).toBeNull();
    expect(masonryEntry({ id:'promoted-tweet-12-ad' }).post).toBeUndefined();
  });
  it('matches reordered posts and a primitive cursor by identity, not child slots', () => {
    const items = ['cursor-bottom', { item:{ id:'list-1' }, entryId:'tweet-1' },
      { item:{ id:'tweet-2' } }].map(masonryEntry);
    const cells = [{ post:true, id:'2' }, { post:true, id:'1' }, { post:false }];
    expect(matchMasonryCells(cells, items, items).map((cell) => cell.item.key))
      .toEqual(['post:2', 'post:1', 'entry:cursor-bottom']);
    // A placeholder cannot borrow a known post's identity.
    expect(matchMasonryCells(cells, items.slice(1), items.slice(1))[2].item).toBeNull();
  });
  it('requires unique row association and refuses duplicate DOM or candidate conflicts', () => {
    const items = [{ id:'tweet-1' }, 'cursor-a', { id:'tweet-2' }, 'cursor-b', { id:'tweet-3' }].map(masonryEntry);
    const cells = [{ post:true, id:'1' }, { post:false }, { post:true, id:'2' },
      { post:false }, { post:true, id:'3' }];
    expect(matchMasonryCells(cells, items, items).map((cell) => cell.item?.key)).toEqual(items.map((item) => item.key));
    expect(matchMasonryCells([{ post:false }, { post:false }], items, items).every((cell) => !cell.item)).toBe(true);
    expect(matchMasonryCells([{ post:true, id:'1' }, { post:true, id:'1' }], items, items)
      .every((cell) => !cell.item)).toBe(true);
    expect(matchMasonryCells([{ post:true, id:'1', postCount:2 }], items, items)[0].item).toBeNull();
    expect(matchMasonryCells([{ post:true, id:'999' }], items, items)[0].item).toBeUndefined();
  });
});

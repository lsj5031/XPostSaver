import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium, webkit } = createRequire(import.meta.url)(process.env.XPS_PLAYWRIGHT);
const engine = process.env.XPS_BROWSER || 'chromium';
const browser = await (engine === 'webkit' ? webkit.launch() : chromium.launch({
  executablePath: process.env.XPS_CHROMIUM, args: ['--disable-background-networking'],
}));
const output = process.env.XPS_EVIDENCE || '/tmp/xps-masonry-ui-evidence';
await mkdir(output, { recursive: true });
const code = await readFile(process.env.XPS_USERSCRIPT || new URL('../x-post-saver-enhanced.user.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../tests/fixtures/masonry-navigation.html', import.meta.url), 'utf8');
const results = {};
const errors = [], requests = [];
const baseline = process.argv.includes('--baseline');
const seamOnly = process.argv.includes('--seam');
const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
await context.route('**/*', (route) => {
  if (!route.request().url().startsWith('data:')) requests.push(route.request().url());
  return route.abort();
});

async function fixture(width, height) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width, height });
  await page.setContent(html);
  await page.addStyleTag({ content: `
    .native-fixed { padding-inline: 12px; }
    .compose, .account { width: 275px; }
    .account { justify-content: space-between; }
    @media (max-width: 900px) {
      #react-root > header[role=banner] { display: none; }
      header[role=banner] > .native-width { display: none; }
    }
  ` });
  await page.evaluate(() => {
    if (innerWidth <= 900) {
      const banner = document.querySelector('header[role=banner]');
      banner.inert = true;
      banner.firstElementChild.setAttribute('aria-hidden', 'true');
    }
    const timeline = document.querySelector('.timeline');
    const template = timeline.firstElementChild;
    const heights = [132, 300, 178, 386, 211, 150, 325];
    const entries = Array.from({ length: 1200 }, (_, index) => ({
      id: index + 1, position: index * 450, height: heights[index % heights.length] + 87,
    }));
    const scroller = {
      _getRenderCandidates() {
        const start = Math.max(0, Math.floor(scrollY / 450) - 3);
        return { allItemsWithPositions: entries, newRenderedItems: entries.slice(start, start + 12) };
      },
      _handleScroll() {
        const { newRenderedItems } = this._getRenderCandidates();
        const mounted = new Map([...timeline.children].map((cell) => [Number(cell.dataset.id), cell]));
        if (newRenderedItems.length === mounted.size && newRenderedItems.every(({ id }) => mounted.has(id))) return;
        timeline.replaceChildren(...newRenderedItems.map(({ id, position }) => {
          if (mounted.has(id)) return mounted.get(id);
          const cell = document.createElement('div');
          cell.dataset.id = id;
          cell.style.cssText = `position:absolute;width:100%;transform:translateY(${position}px)`;
          const card = template.cloneNode(true);
          card.style.minHeight = `${heights[(id - 1) % heights.length]}px`;
          card.dataset.testid = 'tweet';
          card.querySelector('a').href = `/fixture/status/${id}`;
          card.querySelector('time').textContent = `Fixture post ${id}`;
          cell.append(card);
          return cell;
        }));
      },
    };
    timeline.style.height = `${entries.length * 450}px`;
    timeline.__reactFiber$fixture = { stateNode: scroller, memoizedProps: { onNearBottom() {} } };
    scroller._handleScroll();
    window.addEventListener('scroll', () => scroller._handleScroll(), { passive: true });
    window.fixtureClicks = [];
    document.addEventListener('click', (event) => {
      const native = event.target.closest('header[role=banner] :is(a, button), button[data-testid=reply]');
      if (native) {
        event.preventDefault();
        window.fixtureClicks.push(native.getAttribute('aria-label') || native.textContent);
      }
    });
    window.GM_getValue = () => undefined;
    window.GM_setValue = () => {};
  });
  return page;
}

const settle = async (page, columns) => {
  await page.waitForFunction((expected) => {
    const cards = [...document.querySelectorAll('.xps-masonry-item')];
    return cards.length > 10 && new Set(cards.map((card) => card.getBoundingClientRect().left)).size === expected;
  }, columns);
};

const drawer = (page) => page.evaluate(() => {
  const box = (selector) => document.querySelector(selector).getBoundingClientRect();
  const feed = box('[data-testid=primaryColumn]');
  const surface = box('header[role=banner] > div');
  const controls = ['SideNav_NewTweet_Button', 'SideNav_AccountSwitcher_Button'].map((testid) => {
    const node = document.querySelector(`[data-testid=${testid}]`);
    const { left, right, top, bottom } = node.getBoundingClientRect();
    return { testid, left, right, top, bottom, hit: node.contains(document.elementFromPoint(right - 4, (top + bottom) / 2)) };
  });
  return { feed: [feed.left, feed.right], surface: [surface.left, surface.right], controls,
    viewport: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth };
});

const cards = (page) => page.locator('.xps-masonry-item').evaluateAll((nodes) => nodes.map((node) => {
  const { left, top, bottom } = node.getBoundingClientRect();
  return { id: Number(node.dataset.id), left, top, bottom };
}));

async function caretBounds(select, screenshot) {
  return select.evaluate(async (node, png) => {
    const { height, right, top } = node.getBoundingClientRect();
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 12;
    canvas.height = Math.floor(height) - 4;
    const context = canvas.getContext('2d');
    const y = Math.round(top) + 2;
    context.drawImage(image, Math.round(right) - 22, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const points = [];
    for (let offset = 0; offset < data.length; offset += 4) {
      if (Math.min(data[offset], data[offset + 1], data[offset + 2]) < 180) continue;
      const pixel = offset / 4;
      points.push([pixel % canvas.width, Math.floor(pixel / canvas.width)]);
    }
    if (!points.length) return null;
    const xs = points.map(([x]) => x);
    const ys = points.map(([, row]) => row);
    return { width: Math.max(...xs) - Math.min(...xs) + 1, height: Math.max(...ys) - Math.min(...ys) + 1,
      centerError: y + (Math.max(...ys) + Math.min(...ys) + 1) / 2 - (top + height / 2) };
  }, screenshot.toString('base64'));
}

async function measureSeam(page) {
  await page.evaluate(() => scrollTo(0, 38000));
  await page.waitForFunction(() => Number(document.querySelector('.xps-masonry-item')?.dataset.id) > 120);
  const first = (await cards(page)).slice(0, 4);
  const tops = first.map((card) => card.top);
  const seam = first[0].id;
  await page.evaluate((offset) => scrollBy(0, offset), Math.round(Math.min(...tops)) - 300);
  await page.waitForFunction((id) => Number(document.querySelector('.xps-masonry-item')?.dataset.id) < id, seam);
  const previousByColumn = new Map();
  const seamGaps = [];
  for (const card of await cards(page)) {
    const previous = previousByColumn.get(card.left);
    if (previous && previous.id < seam && card.id >= seam) seamGaps.push(card.top - previous.bottom);
    previousByColumn.set(card.left, card);
  }
  await page.screenshot({ path: `${output}/cold-masonry-1440.png` });
  return { first, spread: Math.max(...tops) - Math.min(...tops), seamGaps };
}

try {
  for (const [width, height] of seamOnly ? [[1440, 900]] : [[1440, 900], [820, 720]]) {
    const page = await fixture(width, height);
    const native = await drawer(page);
    assert.equal(await page.locator('.xps-nav-toggle').count(), 0);
    await page.addScriptTag({ content: code });
    await page.locator('.xps-masonry-container').waitFor();
    if (!baseline && !seamOnly) assert.equal(await page.locator('.xps-nav-toggle').count(), 1, `${width}: custom toggle is available`);
    await settle(page, width === 1440 ? 4 : baseline ? 1 : 2);
    if (seamOnly) {
      results.cold = await measureSeam(page);
      await page.close();
      continue;
    }
    const toggle = page.locator('.xps-nav-toggle');
    const present = await toggle.count() === 1;
    if (present) await toggle.click();
    const opened = await drawer(page);
    results[width] = { native, present, opened };
    await page.screenshot({ path: `${output}/drawer-${width}.png` });
    if (!baseline) {
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(opened.surface, [0, 280]);
      assert.deepEqual(opened.feed, [280, opened.viewport]);
      assert.equal(opened.scrollWidth, opened.viewport);
      const home = page.getByRole('link', { name: 'Home', exact: true });
      assert.equal(await home.evaluate((node) => node === document.activeElement), true);
      const more = page.getByRole('button', { name: 'More', exact: true });
      const moreBox = await more.boundingBox();
      assert.ok(opened.controls[0].top >= moreBox.y + moreBox.height, 'Post sits below the last link');
      await home.click();
      await more.click();
      for (const { testid, left, right, top, bottom, hit } of opened.controls) {
        assert.ok(left >= 0 && right <= 280 && hit, `${width}: ${testid} fits and receives clicks at the right edge`);
        await page.mouse.click(right - 4, (top + bottom) / 2);
      }
      assert.deepEqual(await page.evaluate(() => window.fixtureClicks), ['Home', 'More', 'Post', 'Account menu']);
      await page.keyboard.press('Escape');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await toggle.evaluate((node) => node === document.activeElement), true);
      assert.deepEqual((await drawer(page)).feed, [0, opened.viewport]);
      await toggle.click();
      await page.locator('.xps-masonry-item').first().getByRole('button', { name: 'Reply' }).click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.evaluate(() => window.fixtureClicks.at(-1)), 'Reply');
    } else if (present) {
      await page.keyboard.press('Escape');
    }

    const expand = page.getByRole('button', { name: 'Expand X Post Saver panel' });
    await expand.click();
    const select = page.getByRole('combobox', { name: 'Maximum masonry columns' });
    await select.hover();
    const screenshot = await page.screenshot({ path: `${output}/toolbar-${width}.png`, scale: 'css' });
    const caret = results[width].caret = await caretBounds(select, screenshot);
    const gutter = results[width].caretGutter = await select.evaluate((node) => parseFloat(getComputedStyle(node).paddingRight));
    if (!baseline) {
      assert.ok(caret && caret.width >= 8 && caret.width <= 12 && caret.height >= 3 && caret.height <= 7 &&
        Math.abs(caret.centerError) <= 1,
        `painted caret is centered on hover: ${JSON.stringify(caret)}`);
      // The shared toolbar rule must not shrink the select's reserved gutter,
      // or the painted chevron sits on top of "Cols: Auto".
      assert.ok(gutter >= 28, `select keeps a caret gutter: ${gutter}px`);
      await select.selectOption('2');
      assert.equal(await select.inputValue(), '2');
      await select.selectOption('Auto');
    }
    if (width === 1440 && !baseline) {
      await settle(page, 4);
      const packed = (await cards(page)).slice(0, 32);
      const bottoms = new Map();
      const gutters = [];
      for (const card of packed) {
        const prior = bottoms.get(card.left);
        if (prior !== undefined) gutters.push(card.top - prior);
        bottoms.set(card.left, card.bottom);
      }
      assert.ok(gutters.length > 0 && gutters.every((gap) => Math.abs(gap - 12) <= 1), 'initial run uses 12 px gutters');
      results[width].gutters = gutters;
    }
    if (!baseline) {
      await page.getByRole('button', { name: 'Masonry: On' }).click();
      await toggle.waitFor({ state: 'detached' });
      assert.deepEqual(await drawer(page), native, 'disabling masonry restores native geometry and hit testing');
      if (width === 820) {
        assert.equal(await page.locator('header[role=banner]').getAttribute('inert'), '');
        assert.equal(await page.locator('header[role=banner] > div').getAttribute('aria-hidden'), 'true');
      }
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  await writeFile(`${output}/measurements.json`, JSON.stringify({ engine, version: browser.version(), results }, null, 2));
  console.log(`${engine} ${browser.version()} ${seamOnly ? 'seam measured' : baseline ? 'baseline captured' : 'PASS'}`);
} finally {
  await browser.close();
}

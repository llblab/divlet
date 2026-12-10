// Fluid layout: at phone width and at 200% interface size nothing overflows sideways, and values (keys, counts, times, tags)
// keep the width of their text instead of being squashed or wrapped.
import assert from 'node:assert/strict';
import { legacyProject } from '../../core/tests/fixtures/legacy-project.js';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { openRuntime } from '@divlet/core/runtime';

const playwright = await import('playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const cwd = await mkdtemp(path.join(os.tmpdir(), 'divlet-fluid-'));
await cp(path.join(root, 'examples', 'studio'), cwd, { recursive: true });
await legacyProject(path.join(cwd, 'project.divlet'), { demo: true });
const runtime = await openRuntime({ cwd, watch: false });
const activityText = 'Adding orange accents and replacing the hero mockup with a real historical screenshot';
runtime.setAgent({ connected: true, busy: true, activity: activityText });
// The busy transition owns its initial timestamp; set the elapsed fixture only after that transition.
runtime.setAgent({ since: new Date(Date.now() - 113000).toISOString() });
const launch = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
if (process.env.PI_DIVLET_CHROMIUM_EXECUTABLE) launch.executablePath = process.env.PI_DIVLET_CHROMIUM_EXECUTABLE;
const errors = [], checks = [];
let browser;
try {
  browser = await playwright.chromium.launch(launch);
  for (const [width, size] of [[390, 100], [390, 200], [820, 100], [1500, 100]]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    if (width >= 820) await context.addInitScript(value => { if (window.top === window) localStorage.setItem('divlet:width:sidebar', String(value)); }, width === 820 ? 240 : 480);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(runtime.url); await page.waitForFunction(() => document.querySelectorAll('.artboard').length > 0);
    await page.evaluate(async size => { (await import('./lib/help.js')).setUiSize(size); const m = await import('./lib/store.js'); m.selectArtboards(['welcome']); m.selectNodes('welcome', ['nav']); }, size);
    const readableNumbers = label => page.evaluate(label => {
      const context = document.createElement('canvas').getContext('2d');
      return [...document.querySelectorAll('#inspector .num-input, #inspector .vf-input:not(.color-hex)')].flatMap(input => {
        if (!input.getBoundingClientRect().width) return [];
        const text = input.value || input.placeholder;
        const style = getComputedStyle(input);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const needed = context.measureText(text).width;
        const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return needed > available + 1 ? [`${label}: ${input.dataset.key} clips ${JSON.stringify(text)} (${needed.toFixed(1)}px > ${available.toFixed(1)}px)`] : [];
      });
    }, label);
    await page.locator('#inspector [data-key="opacity"]').waitFor();
    assert.deepEqual(await readableNumbers(`${width}px@${size}% element`), []);
    // The copy's width follows the box model's band, and the copy lays itself out again as the panel settles, so wait for
    // its own geometry to stop moving instead of for one measurement that happens to be large enough.
    await page.waitForFunction(() => {
      const diagram = document.querySelector('#inspector .br-box');
      if (!(diagram?.getBoundingClientRect().width > 100)) return false;
      const frame = diagram.getBoundingClientRect(), inspector = document.querySelector('#inspector').getBoundingClientRect();
      const key = [frame.width, frame.right, inspector.right, ...[...document.querySelectorAll('#inspector .br-col .br-field')].map(node => node.getBoundingClientRect().right)].map(value => Math.round(value * 10)).join(',');
      const settled = window.__brBoxKey === key;
      window.__brBoxKey = key;
      return settled;
    }, null, { timeout: 8000 });
    const compactShape = await page.evaluate(() => {
      // The ring keeps its four corner values whole at every width, inside its own frame and the inspector's; the radius for
      // all corners and the side it colours live under the ring and wrap rather than clip.
      const diagram = document.querySelector('#inspector .br-box'), inspector = document.querySelector('#inspector').getBoundingClientRect();
      const radius = document.querySelector('#inspector [data-key="radius-tl"]'), style = getComputedStyle(radius);
      const context = document.createElement('canvas').getContext('2d');
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const frame = diagram.getBoundingClientRect(), cell = radius.getBoundingClientRect();
      const middle = document.querySelector('#inspector .br-centre');
      return {
        // No corner field covers the frame, and every one stays inside the inspector.
        columns: [...document.querySelectorAll('#inspector .br-col .br-field')].every(node => { const box = node.getBoundingClientRect(); return box.right <= inspector.right + 1 && box.left >= inspector.left - 1 && !(Math.min(box.right, frame.right) - Math.max(box.left, frame.left) > 1 && Math.min(box.bottom, frame.bottom) - Math.max(box.top, frame.top) > 1); }) ? 3 : 0,
        // `full` has no unit, so the field gives its unit button's room to the word: the number box plus that room must hold it.
        readable: context.measureText('full').width <= radius.clientWidth + (radius.closest('.vf').querySelector('.vf-unit:not([hidden])')?.offsetWidth ?? 0) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 1,
        inside: frame.right <= inspector.right + 1 && cell.right <= frame.right + 1 && !!middle && middle.scrollWidth <= middle.clientWidth + 1,
      };
    });
    assert.deepEqual(compactShape, { columns: 3, readable: true, inside: true }, `the ring keeps its four corner values whole inside its frame at ${width}px/${size}%`);
    const spacingCollisions = await page.locator('#inspector .boxmodel').evaluate(model => {
      const fields = [...model.querySelectorAll('.bm-field')].map(node => node.getBoundingClientRect());
      const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      const bad = [];
      for (let a = 0; a < fields.length; a++) for (let b = a + 1; b < fields.length; b++) if (overlaps(fields[a], fields[b])) bad.push(`fields ${a}/${b} overlap`);
      for (const caption of model.querySelectorAll('.bm-caption')) if (fields.some(field => overlaps(caption.getBoundingClientRect(), field))) bad.push(`${caption.textContent} covers a field`);
      if (model.scrollWidth > model.clientWidth + 1) bad.push('box model overflows');
      return bad;
    });
    assert.deepEqual(spacingCollisions, [], `independent spacing targets and named box-model bands at ${width}px/${size}%`);
    await page.evaluate(async () => (await import('./lib/store.js')).selectNodes('welcome', []));
    await page.locator('#inspector [data-key="width"]').waitFor();
    assert.deepEqual(await readableNumbers(`${width}px@${size}% artboard`), []);
    await page.evaluate(async () => (await import('./lib/store.js')).selectNodes('welcome', ['nav']));
    await page.locator('#inspector [data-key="opacity"]').waitFor();
    const audit = label => page.evaluate(label => {
      const bad = [];
      const roots = ['#sidebar', '#inspector', '#help', '#palette', '#project', '#brand', '#side-tabs', '#dock', '.menu'].map(selector => document.querySelector(selector)).filter(node => node && !node.hidden && node.getClientRects().length);
      for (const rootNode of roots) {
        const box = rootNode.getBoundingClientRect();
        if (rootNode.scrollWidth > rootNode.clientWidth + 1) bad.push(`${label}: ${rootNode.id || rootNode.className} scrolls sideways (${rootNode.scrollWidth} > ${rootNode.clientWidth})`);
        for (const node of rootNode.querySelectorAll('*')) {
          const r = node.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.right > box.right + 1.5 && getComputedStyle(node).position !== 'fixed') bad.push(`${label}: <${node.localName} class="${String(node.className).slice(0, 30)}"> sticks out of ${rootNode.id || rootNode.className} by ${Math.round(r.right - box.right)}px`);
          if (node.matches('kbd, .badge, .times, .dir-tag, .menu-keys, time') && node.scrollWidth > node.clientWidth + 1) bad.push(`${label}: value <${node.localName}> is clipped`);
        }
      }
      return bad.slice(0, 6);
    }, label);
    const surfaces = {
      inspector: async () => {},
      layers: async () => { await page.locator('#open-layers').click(); },
      history: async () => { await page.locator('#open-history').click(); },
      agent: async () => { await page.locator('#open-agent').click(); },
      shortcuts: async () => { await page.locator('#open-agent').click().catch(() => {}); await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelector('#viewport').focus()); await page.keyboard.press('?'); },
      palette: async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Control+k'); },
    };
    for (const [name, open] of Object.entries(surfaces)) {
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
      await open(); await page.waitForTimeout(250);
      if (['layers', 'history', 'agent'].includes(name)) {
        const density = await page.evaluate(async size => { const sidebar = await import('./lib/sidebar.js'), width = document.querySelector('#sidebar').getBoundingClientRect().width / (size / 100); return { expected: width < 265 ? 'tiny' : width < 320 ? 'narrow' : 'wide', actual: document.documentElement.dataset.sidebar, helper: sidebar.widthSize() }; }, size);
        assert.equal(density.actual, density.expected, 'sidebar density uses interface pixels rather than scaled screen pixels');
        assert.equal(density.helper, density.expected);
      }
      const bad = await audit(`${width}px@${size}% ${name}`);
      assert.deepEqual(bad, [], bad.join('\n'));
      await page.evaluate(() => { for (const [id, count] of [['diag-count', '1234'], ['agent-count', '99+']]) { const n = document.getElementById(id); n.hidden = false; n.textContent = count; } });
      const tabIssues = await page.evaluate(() => [...document.querySelectorAll('#side-tabs .tab')].flatMap(tab => {
        const box = tab.getBoundingClientRect(), label = tab.querySelector('.tool-label');
        const icon = tab.querySelector('.icon').getBoundingClientRect(), text = label.getBoundingClientRect();
        const iconLeft = icon.right <= text.left + 0.5 && icon.top < text.bottom && icon.bottom > text.top;
        return !iconLeft || [...tab.querySelectorAll('.icon, .tool-label, .badge:not([hidden])')].some(n => { const r = n.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1; }) || label.scrollWidth > label.clientWidth + 1 ? [label.textContent] : [];
      }));
      assert.deepEqual(tabIssues, [], `whole tab labels at ${width}px/${size}% ${name}`);
      if (name === 'agent') {
        const activity = await page.evaluate(() => {
          const composer = document.querySelector('#agent .agent-composer'), card = composer.querySelector(':scope > .agent-status');
          const spinner = card.querySelector('.spinner'), time = card.querySelector('time'), text = card.querySelector('.agent-status-text');
          const stop = composer.querySelector('#ask-send'), input = composer.querySelector('.ask-input'), panel = document.querySelector('#sidebar').getBoundingClientRect();
          const a = spinner.getBoundingClientRect(), t = text.getBoundingClientRect(), clock = time.getBoundingClientRect(), s = stop.getBoundingClientRect();
          const center = box => (box.top + box.bottom) / 2;
          return {
            busySurface: composer.classList.contains('is-busy') && composer.querySelector('.ask-scope').hidden && card.querySelector('.ask-stop').hidden,
            aligned: Math.abs(center(a) - center(t)) < 2 && Math.abs(center(a) - center(clock)) < 2,
            ordered: a.right <= t.left + 1 && t.right <= clock.left + 1,
            headerAboveInput: card.getBoundingClientRect().bottom <= input.getBoundingClientRect().top + 1,
            noPrefix: !text.textContent.startsWith('Agent ·'),
            ellipsis: getComputedStyle(text).textOverflow === 'ellipsis' && getComputedStyle(text).whiteSpace === 'nowrap',
            reachable: stop.classList.contains('is-stop') && s.top >= panel.top && s.bottom <= panel.bottom && s.right <= panel.right + 1,
            clock: /^\d+:\d{2}$/.test(time.textContent) && time.scrollWidth <= time.clientWidth + 1,
          };
        });
        assert.deepEqual(activity, { busySurface: true, aligned: true, ordered: true, headerAboveInput: true, noPrefix: true, ellipsis: true, reachable: true, clock: true }, `busy composer header and Stop at ${width}px/${size}%`);
        runtime.setAgent({ busy: false });
        await page.waitForFunction(() => !document.querySelector('.ask-scope').hidden);
        for (const mode of ['board', 'node']) {
          const contextGap = await page.evaluate(async mode => {
            const m = await import('./lib/store.js'); m.selectArtboards(mode === 'board' ? [] : ['welcome']); if (mode === 'node') m.selectNodes('welcome', ['nav']);
            const scope = document.querySelector('.ask-scope'), box = scope.getBoundingClientRect(), input = document.querySelector('.ask-input').getBoundingClientRect();
            const end = Math.max(...[...scope.querySelectorAll('span')].map(n => n.getBoundingClientRect().bottom));
            return { contained: end <= box.bottom + 1, gap: (input.top - end) / (box.width / scope.offsetWidth) };
          }, mode);
          assert.ok(contextGap.contained && contextGap.gap >= 4, `${mode} context stays above the input at ${width}px/${size}%: ${JSON.stringify(contextGap)}`);
        }
        runtime.setAgent({ busy: true, activity: activityText });
        runtime.setAgent({ since: new Date(Date.now() - 113000).toISOString() });
        await page.locator('#agent .agent-composer > .agent-status:not([hidden])').waitFor();
        const panelWidth = await page.locator('#sidebar').evaluate(node => node.getBoundingClientRect().width);
        await page.locator('#open-agent').click();
        await page.locator('#agent-status-dock > .agent-status').waitFor();
        const floating = async label => {
          await page.waitForFunction(() => {
            if (!document.documentElement.classList.contains('w720')) return true;
            return document.querySelector('#inspector').getBoundingClientRect().bottom <= document.querySelector('.agent-status').getBoundingClientRect().top + 1;
          });
          const result = await page.evaluate(panelWidth => {
            const card = document.querySelector('.agent-status'), tabs = document.querySelector('#side-tabs'), stop = card.querySelector('.ask-stop'), text = card.querySelector('.agent-status-text');
            const b = card.getBoundingClientRect(), t = tabs.getBoundingClientRect(), s = stop.getBoundingClientRect(), scale = Number.parseFloat(document.documentElement.style.getPropertyValue('--ui')) || 1;
            const hit = document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2);
            return {
              width: Math.abs(b.width - panelWidth) < 1 && Math.abs(b.width - t.width) < 1 && Math.abs(b.left - t.left) < 1,
              above: b.bottom <= t.top && t.top - b.bottom <= 10 * scale,
              viewport: b.top >= 0 && b.left >= 0 && b.right <= innerWidth + 1 && b.bottom <= innerHeight,
              stop: s.top >= b.top && s.bottom <= b.bottom && s.left >= b.left && s.right <= b.right && !!hit?.closest('.ask-stop'),
              one: document.querySelectorAll('.agent-status').length === 1 && document.querySelectorAll('.ask-stop').length === 1,
              ellipsis: getComputedStyle(text).textOverflow === 'ellipsis' && getComputedStyle(text).whiteSpace === 'nowrap',
            };
          }, panelWidth);
          assert.deepEqual(result, { width: true, above: true, viewport: true, stop: true, one: true, ellipsis: true }, `${label}: floating activity at ${width}px/${size}%`);
        };
        await floating('normal');
        await page.evaluate(async () => (await import('./lib/canvas.js')).openExpanded('welcome'));
        assert.equal(await page.locator('#sidebar-foot').isVisible(), false, 'expanded browsing hides the whole footer, including activity');
        await page.evaluate(async () => (await import('./lib/canvas.js')).closeExpanded());
        await floating('return from expanded');
        runtime.setAgent({ activity: 'processing_'.repeat(500) });
        await page.waitForFunction(() => document.querySelector('.agent-status-text').textContent.includes('processing_'));
        await floating('long unbroken status');
        const textOverflow = await page.locator('.agent-status-text').evaluate(node => ({ text: node.textContent.length, scroll: node.scrollWidth, client: node.clientWidth }));
        assert.ok(textOverflow.scroll > textOverflow.client, `long activity clips with ellipsis on one row, not over Stop or the tabs: ${JSON.stringify(textOverflow)}`);
        runtime.setAgent({ activity: activityText });
        await page.locator('#open-agent').click();
      }
    }
    await page.close();
  }
  checks.push('inspector, layers, history, agent, shortcuts and palette never overflow sideways at 390px, 390px/200% and 820px; keys, counts, times and tags are never clipped');
  checks.push('numeric fields show their whole current/default values for element and artboard inspection, including at 200% UI size');
  checks.push('agent activity stays on one row (spinner, ellipsized text without Agent · prefix, timer and Stop), including phone/200%');
  checks.push('tab icons stay left of complete labels with unclipped counters, open/folded and phone/200%; context text stays separate from the prompt');
  checks.push('folded activity matches the remembered sidebar width above unmoved tabs, with one reachable Stop, single-row ellipsis and phone inspector clearance at 100/200%');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ status: 'passed', checks }, null, 2));
} finally { await browser?.close(); await runtime.close(); await rm(cwd, { recursive: true, force: true }); }

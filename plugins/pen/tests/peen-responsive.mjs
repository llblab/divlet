// An independent comparison: Peen layout at two widths, then a real Chromium render of the imported native CSS.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { parseDocument, findLayoutNode, layoutFor } from '@divlet/peen/core';
import importer from '../index.js';
import { readProject } from '../../../core/lib/project.ts';
import { prepareFrame } from '../../../core/lib/render.ts';

const source = { version: '2.21', variables: { spacing: { type: 'number', value: 8 } }, children: [
  { id: 'card', type: 'frame', width: 120, height: 100, fill: '#abcdef', layout: 'vertical', padding: '$spacing', gap: '$spacing', divlet: { attrs: { 'data-probe': 'outer' } }, children: [
    { id: 'short', type: 'rectangle', width: 24, height: 16, fill: '#fff', divlet: { attrs: { 'data-probe': 'short' } } },
    { id: 'flexible', type: 'rectangle', width: 'fill_container', height: 16, fill: '#123456', divlet: { attrs: { 'data-probe': 'flexible' } } },
  ] },
] };
const { text } = importer.convert(new TextEncoder().encode(JSON.stringify(source)), { name: 'Responsive' });
const { frames: [frame], settings } = readProject(JSON.parse(text));
assert.ok(Object.values(settings.tokens).includes('8px'));
const { html } = await prepareFrame(frame, { settings });
const browser = await chromium.launch({ executablePath: process.env.PI_DIVLET_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setContent(html);
  assert.equal(await page.locator('[data-probe=outer]').evaluate(node => getComputedStyle(node).display), 'flex');
  for (const width of [120, 240]) {
    const trial = structuredClone(source); trial.children[0].width = width;
    await page.locator('[data-probe=outer]').evaluate((node, size) => { node.style.width = `${size}px`; }, width);
    const root = layoutFor(parseDocument(trial), 'card').pages[0].root;
    for (const id of ['short', 'flexible']) {
      const expected = findLayoutNode(root, id).bounds;
      const actual = await page.locator(`[data-probe=${id}]`).evaluate(node => {
        const { width, height, x, y } = node.getBoundingClientRect(); return { x, y, width, height };
      });
      assert.deepEqual(actual, expected);
    }
  }
  console.log('Peen and native CSS agree on layer geometry at both widths; flow stays editable.');
} finally { await browser.close(); }

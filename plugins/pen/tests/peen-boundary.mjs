// Audit the installed public Peen API, not the plugin's own interpretation or Peen internals.
import assert from 'node:assert/strict';
import { Session } from '@divlet/peen';
import { parseDocument, expandNode, layoutDocument, layoutEntries, resourceReferences, resolvePath, resolveVariables, variableValue } from '@divlet/peen/core';

const input = { version: '2.26', variables: { ink: { type: 'color', value: '#123456' } }, children: [{ id: 'page', type: 'page', children: [
  { id: 'card', type: 'frame', reusable: true, layout: 'vertical', width: 200, height: 100, children: [{ id: 'label', type: 'text', content: 'Label', fill: '$ink' }] },
  { id: 'instance', type: 'ref', ref: 'card', descendants: { label: { id: 'replacement', type: 'rectangle', width: 16, height: 16 } } },
  { id: 'asset', type: 'rectangle', width: 10, height: 10, fill: [{ type: 'image', url: 'asset.png' }], divlet: { attrs: { title: '$ink' } } },
  { id: 'triangle', type: 'polygon', width: 64, height: 64, polygonCount: 3, cornerRadius: 4, fill: '$ink' },
] }] };
const doc = parseDocument(input);
const [, ref, asset] = doc.children[0].children;
const occurrence = expandNode(doc, ref);
const layout = layoutDocument(doc);
const entries = [...layoutEntries(layout.pages[0].root)];
assert.equal(occurrence.children[0].id, 'replacement');
assert.ok(entries.some(([address]) => address === 'instance/replacement'));
assert.throws(() => resolvePath(doc, 'instance/label'), { code: 'node-not-found' });
assert.deepEqual(resourceReferences(doc), [{ kind: 'image', source: 'asset.png', nodeId: 'asset' }]);
assert.equal(variableValue(doc, 'ink'), '#123456');
assert.equal(resolveVariables(doc, asset).divlet.attrs.title, '#123456', 'blind resolution would modify an opaque Divlet attribute');
assert.equal(input.children[0].children[2].divlet.attrs.title, '$ink');

const session = Session.from(input);
const html = (await session.renderNodes(['instance'], 'html-css', { includeLayerIds: true })).outputs[0].data;
assert.match(html, /data-id="replacement"[^>]+position:absolute[^>]+width:16px/);
assert.doesNotMatch(html, /\bcomponent\b|\bdescendants\b/);
const svg = (await session.renderNodes(['triangle'], 'svg')).outputs[0].data;
assert.match(svg, / d="M[^"AQCL]+ L[^"AQC]+ Z"/, 'the rounded triangle is exported with straight segments only');
console.log('Verified: replacement path, resource inventory, opaque-field substitution, fixed HTML output and straight polygon corners.');

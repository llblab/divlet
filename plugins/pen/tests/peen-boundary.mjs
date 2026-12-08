// Reproduce release boundary cases against the installed public Peen API and the Divlet importer independently.
import assert from 'node:assert/strict';
import { Session } from '@divlet/peen';
import { parseDocument, expandNode, layoutDocument, layoutEntries, resourceReferences, resolveOccurrences, resolvePath, resolveVariables, variableValue } from '@divlet/peen/core';
import importer from '../index.js';
import { flatMesh } from '../../../core/tests/fixtures/native-mesh.js';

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
const [sourcePage] = resolveOccurrences(doc, { opaqueFields: ['divlet'] });
assert.equal(sourcePage.children[1].children[0].authoredAddress, 'instance/label');
assert.equal(sourcePage.children[1].children[0].address, 'instance/replacement');
assert.equal(sourcePage.children[2].node.divlet.attrs.title, '$ink');

const session = Session.from(input);
const html = (await session.renderNodes(['instance'], 'html-css', { includeLayerIds: true })).outputs[0].data;
assert.match(html, /data-id="replacement"[^>]+position:absolute[^>]+width:16px/);
assert.doesNotMatch(html, /\bcomponent\b|\bdescendants\b/);
const fixture = { version: '2.21', children: [
  { id: 'mesh', type: 'rectangle', width: 64, height: 64, fill: flatMesh() },
  { id: 'triangle', type: 'polygon', width: 64, height: 64, polygonCount: 3, cornerRadius: 4, fill: '#123456' },
  { id: 'hug', type: 'frame', x: 40, width: 'fit_content(120)', height: 64, layout: 'vertical' },
] };
const peen = Session.from(fixture);
const diagnostics = [];
const { outputs: [mesh, triangle] } = await peen.renderNodes(['mesh', 'triangle'], 'svg', { onDiagnostic: issue => diagnostics.push(issue) });
const native = JSON.parse(importer.convert(new TextEncoder().encode(JSON.stringify(fixture)), { name: 'Release boundary' }).text);
const frames = new Map(native.frames.map(frame => [frame.id, frame]));
assert.deepEqual(diagnostics, []);
const meshImage = mesh.data.match(/href="(data:image\/png;base64,[^"]+)"/)?.[1];
assert.ok(meshImage && native.css.includes(meshImage), 'Divlet imports the same mesh that Peen renders');
const polygon = triangle.data.match(/ d="([^"]+)"/)?.[1];
assert.match(polygon, /A4 4/);
assert.ok(Object.values(frames.get('triangle').nodes).some(node => node.tag === 'path' && node.attrs.d === polygon), 'Divlet imports the same arcs that Peen renders');
assert.equal(peen.layoutFor('hug').pages[0].width, 160, 'page extent includes the 40px layer offset');
assert.equal(frames.get('hug').artboard.width, 120, 'import uses the measured layer width, not page extent');
console.log(JSON.stringify({
  sharedWithPeen: ['mesh PNG', 'rounded polygon path', 'intrinsic artboard layer bounds'],
  editableInputs: ['authored and effective replacement address', 'opaque extension property', 'resource inventory', 'literal variable lookup'],
}, null, 2));

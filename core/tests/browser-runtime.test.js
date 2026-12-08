// Shared vectors for the two project writers: the same contract tool calls run against the Node runtime and the browser
// runtime must produce the same models, versions, summaries, refusals, rendered pages and Undo/Redo outcomes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRuntime } from '@divlet/core/runtime';
import { BrowserRuntime } from '../lib/browser-runtime.ts';
import { runOnRuntime } from '../lib/tools.ts';
import { compileClasses, unknownClasses } from '../lib/engine.ts';
import { parseNativeJson } from '../lib/model.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const landing = await fs.readFile(path.join(root, 'examples/landing/landing.divlet'), 'utf8');
const engine = { compile: (tokens, candidates) => compileClasses(tokens, candidates, root), unknown: input => unknownClasses({ ...input, base: root }) };

const editable = JSON.stringify({ schemaVersion: 1, frames: [{
  id: 'index', name: 'Editable parity', version: 1, artboard: { x: 0, y: 0, width: 390, height: 844 }, rootId: 'root',
  nodes: {
    root: { id: 'root', type: 'element', tag: 'main', children: ['content'] },
    content: { id: 'content', type: 'element', tag: 'section', children: ['mark'] },
    mark: { id: 'mark', type: 'element', tag: 'div', children: ['label'] },
    label: { id: 'label', type: 'text', content: 'Editable text' },
  },
}] });

async function pair(source = landing) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'divlet-browser-runtime-'));
  const file = path.join(directory, 'landing.divlet');
  await fs.writeFile(file, source);
  const node = await openRuntime({ file, watch: false, createDemo: false });
  const stored = [];
  const browser = await BrowserRuntime.open({ source, file: 'landing.divlet', projectId: 'browser-copy', compiler: engine, persist: text => { stored.push(text); } });
  return { node, browser, stored, close: async () => { await node.close(); await browser.close(); await fs.rm(directory, { recursive: true, force: true }); } };
}

/** Run one call on both writers; both must succeed alike or refuse with the same code. */
async function both(writers, name, args) {
  const outcome = async runtime => { try { return { ok: true, value: await runOnRuntime(name, structuredClone(args), runtime) }; } catch (error) { return { ok: false, code: error.code, message: error.message }; } };
  const [node, browser] = [await outcome(writers.node), await outcome(writers.browser)];
  assert.equal(browser.ok, node.ok, `${name}: ${JSON.stringify(node.ok ? null : node.code)} vs ${JSON.stringify(browser.ok ? null : browser.code)} (${browser.message ?? node.message ?? ''})`);
  if (!node.ok) assert.equal(browser.code, node.code, `${name} refuses alike`);
  return { ok: node.ok, node: node.value, browser: browser.value, code: node.code };
}

test('native structural edits on both writers retain stored null metadata and override deletions', async t => {
  const source = JSON.parse(await fs.readFile(path.join(root, 'examples/handoff/workshops.divlet'), 'utf8'));
  const frame = source.frames[0];
  frame.nodes.heading.metadata = { binding: null, nested: { unanswered: null } };
  frame.nodes['seat-action'].metadata.retired = null;
  frame.nodes['seat-action'].descendants['hold-action'] = { metadata: { rationale: null } };
  frame.nodes.main.children.push('local-component', 'local-ref');
  frame.nodes['local-component'] = { id: 'local-component', type: 'element', tag: 'span', reusable: true, children: ['local-label'] };
  frame.nodes['local-label'] = { id: 'local-label', type: 'text', content: 'Local note', metadata: { intent: 'Shared text note' } };
  frame.nodes['local-ref'] = { id: 'local-ref', type: 'ref', ref: 'local-component', descendants: { 'local-label': { metadata: { intent: null } } } };
  const writers = await pair(JSON.stringify(source));
  t.after(() => writers.close());
  const model = () => writers.node.getEntry('workshop').document;
  const edit = async op => {
    const result = await both(writers, 'divlet_edit', { frameId: 'workshop', expectedVersion: model().version, op });
    assert.ok(result.ok, JSON.stringify(result)); sameState(writers, op.type); return result.node.ids;
  };
  const [copy] = await edit({ type: 'duplicate', id: 'seat-action' });
  assert.deepEqual(model().nodes[copy].metadata, frame.nodes['seat-action'].metadata);
  assert.deepEqual(model().nodes[copy].descendants, frame.nodes['seat-action'].descendants);
  const [headingCopy, actionCopy] = await edit({ type: 'duplicate', ids: ['heading', 'seat-action'] });
  assert.deepEqual(model().nodes[headingCopy].metadata, frame.nodes.heading.metadata);
  assert.deepEqual(model().nodes[actionCopy].descendants, frame.nodes['seat-action'].descendants);
  await edit({ type: 'rename', id: 'local-label', to: 'new-label' });
  assert.deepEqual(model().nodes['local-ref'].descendants, { 'new-label': { metadata: { intent: null } } });
  await edit({ type: 'rename', id: actionCopy, to: 'renamed-action' });
  assert.deepEqual(model().nodes['renamed-action'].descendants, frame.nodes['seat-action'].descendants);
  await edit({ type: 'detach', id: 'renamed-action' });
  assert.equal(model().nodes['renamed-action'].metadata.retired, null);
  assert.equal(Object.hasOwn(model().nodes['renamed-action'].metadata, 'rationale'), false, 'a local removal remains effective after detaching');
  assert.ok((await both(writers, 'divlet_undo', { frameId: 'workshop' })).ok);
  assert.deepEqual(model().nodes['renamed-action'].descendants, frame.nodes['seat-action'].descendants);
  assert.ok((await both(writers, 'divlet_undo', { frameId: 'workshop', redo: true })).ok);
  assert.equal(model().nodes['renamed-action'].metadata.retired, null);
  sameState(writers, 'structural metadata Undo/Redo');
});

test('new insert and wrap specs retain sparse null behavior independently of stored snapshots', async t => {
  const source = await fs.readFile(path.join(root, 'examples/handoff/workshops.divlet'), 'utf8');
  const writers = await pair(source);
  t.after(() => writers.close());
  const model = () => writers.node.getEntry('workshop').document;
  const spec = { tag: 'section', attrs: { title: null, 'data-example': 'kept' }, style: { color: null, display: 'block' } };
  const edit = async op => {
    const result = await both(writers, 'divlet_edit', { frameId: 'workshop', expectedVersion: model().version, op });
    assert.ok(result.ok, JSON.stringify(result)); sameState(writers, op.type); return model().nodes[result.node.ids[0]];
  };
  for (const op of [{ type: 'insert', parentId: 'main', spec }, { type: 'wrap', id: 'heading', spec }]) {
    const node = await edit(op);
    assert.deepEqual(node.attrs, { 'data-example': 'kept' });
    assert.deepEqual(node.style, { display: 'block' });
  }
  const instance = await edit({ type: 'insert', parentId: 'main', spec: { ref: 'library/hold-action', descendants: { 'hold-action': { metadata: { rationale: null } } } } });
  assert.deepEqual(instance.descendants, { 'hold-action': { metadata: {} } });
});

const pick = (value, keys) => Object.fromEntries(keys.filter(key => value && key in value).map(key => [key, value[key]]));
const RESULT = ['documentId', 'version', 'revision', 'seq', 'summary', 'changedNodeIds', 'rerendered', 'saved', 'ids', 'removed', 'project'];

function sameState(writers, label) {
  const ids = [...writers.node.documents.keys()];
  assert.deepEqual([...writers.browser.documents.keys()], ids, `${label}: frame order`);
  assert.deepEqual(writers.browser.settings, writers.node.settings, `${label}: project settings`);
  for (const id of ids) {
    const [node, browser] = [writers.node.documents.get(id), writers.browser.documents.get(id)];
    assert.deepEqual(browser.document, node.document, `${label}: model of ${id}`);
    assert.equal(browser.html, node.html, `${label}: rendered page of ${id}`);
    assert.deepEqual(browser.uses, node.uses, `${label}: component uses of ${id}`);
  }
  assert.deepEqual(writers.browser.historyHead().canUndo, writers.node.historyHead().canUndo);
  // The Node host also says where a removed frame's generated files went; the browser host has no files.
  const log = runtime => runtime.history.map(change => [change.kind, change.documentId, change.summary.replace(' (its files are in divlet/.trash)', '')]);
  assert.deepEqual(log(writers.browser), log(writers.node), `${label}: action log`);
}

const historyState = runtime => structuredClone({
  settings: runtime.settings, documents: [...runtime.documents].map(([id, item]) => [id, item.document, item.render, item.html]),
  selection: runtime.selection, revision: runtime.revision, history: runtime.history,
  undo: runtime.undoStack, redo: runtime.redoStack, timeline: runtime.readTimeline(),
});

async function holdQueue(runtime) {
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const done = runtime.enqueue(() => { entered(); return gate; });
  await started;
  return { release, done };
}
const snapshotText = state => state.documents.find(([id]) => id === 'index')[1].nodes.label.content;
const outcome = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, code: error.code }));

test('Undo restores declaration order after removing a literal style property in both writers', async () => {
  const source = JSON.parse(editable);
  source.frames[0].nodes.root.style = { 'padding-left': '20px', padding: '10px' };
  const original = Object.entries(source.frames[0].nodes.root.style);
  const writers = await pair(JSON.stringify(source));
  try {
    const changed = await both(writers, 'divlet_patch', { frameId: 'index', expectedVersion: 1, patch: { nodes: { root: { style: { 'padding-left': null } } } } });
    assert.equal(changed.ok, true);
    const restored = [];
    for (const runtime of [writers.node, writers.browser]) {
      assert.deepEqual(Object.entries(runtime.documents.get('index').document.nodes.root.style), [['padding', '10px']]);
      await runtime.undo();
      restored.push(Object.entries(runtime.documents.get('index').document.nodes.root.style));
    }
    assert.deepEqual(restored, [original, original], 'both writers must restore authored order, not just equal property values');
    for (const runtime of [writers.node, writers.browser]) {
      await runtime.redo();
      assert.deepEqual(Object.entries(runtime.documents.get('index').document.nodes.root.style), [['padding', '10px']]);
      await runtime.undo();
      assert.deepEqual(Object.entries(runtime.documents.get('index').document.nodes.root.style), original);
    }
    const disk = JSON.parse(await fs.readFile(writers.node.projectPath, 'utf8'));
    const browser = JSON.parse(writers.browser.source());
    for (const source of [disk, browser]) assert.deepEqual(Object.entries(source.frames[0].nodes.root.style), original, 'accepted serialization retains declaration order');
    sameState(writers, 'exact repeated style history');
  } finally { await writers.close(); }
});

test('grouped Undo commits declaration-order changes even when values return equal', async () => {
  const source = JSON.parse(editable);
  source.frames[0].nodes.root.style = { 'padding-left': '20px', padding: '10px' };
  const writers = await pair(JSON.stringify(source));
  try {
    for (const runtime of [writers.node, writers.browser]) {
      await runtime.patch({ documentId: 'index', expectedVersion: 1, group: 'style-order', patch: { nodes: { root: { style: { 'padding-left': null } } } } });
      await runtime.patch({ documentId: 'index', expectedVersion: 2, group: 'style-order', patch: { nodes: { root: { style: { 'padding-left': '20px' } } } } });
      assert.deepEqual(Object.keys(runtime.documents.get('index').document.nodes.root.style), ['padding', 'padding-left']);
      const revision = runtime.revision;
      await runtime.undo();
      assert.deepEqual(Object.keys(runtime.documents.get('index').document.nodes.root.style), ['padding-left', 'padding']);
      assert.equal(runtime.documents.get('index').document.version, 4);
      assert.equal(runtime.revision, revision + 1);
      await runtime.redo();
      assert.deepEqual(Object.keys(runtime.documents.get('index').document.nodes.root.style), ['padding', 'padding-left']);
      assert.equal(runtime.documents.get('index').document.version, 5);
    }
    sameState(writers, 'value-equal ordered history');
  } finally { await writers.close(); }
});

test('whole-style history refuses later same-block edits but retains unrelated metadata', async () => {
  const source = JSON.parse(editable);
  source.frames[0].nodes.root.style = { 'padding-left': '20px', padding: '10px' };
  for (const conflict of [true, false]) {
    const writers = await pair(JSON.stringify(source));
    try {
      for (const runtime of [writers.node, writers.browser]) {
        await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { root: { style: { 'padding-left': null } } } } });
        await runtime.patch({ documentId: 'index', expectedVersion: 2, undoable: false, patch: conflict ? { nodes: { root: { style: { 'padding-right': '30px' } } } } : { metadata: { later: true } } });
        if (conflict) {
          const before = historyState(runtime), serialized = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), writes = writers.stored.length;
          await assert.rejects(runtime.undo(), { code: 'CANNOT_UNDO' });
          assert.deepEqual(historyState(runtime), before);
          assert.equal(runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), serialized);
          assert.equal(writers.stored.length, writes);
        } else {
          await runtime.undo();
          assert.deepEqual(runtime.documents.get('index').document.metadata, { later: true });
          assert.deepEqual(Object.keys(runtime.documents.get('index').document.nodes.root.style), ['padding-left', 'padding']);
        }
      }
      sameState(writers, conflict ? 'atomic style conflict' : 'unrelated metadata preservation');
    } finally { await writers.close(); }
  }
});

test('stored-null override style operations survive real writer Undo and Redo', async () => {
  const source = JSON.parse(editable), nodes = source.frames[0].nodes;
  nodes.content.reusable = true; nodes.root.children = ['content', 'instance'];
  nodes.instance = { id: 'instance', type: 'ref', ref: 'index/content', descendants: { content: { style: { padding: null, color: 'red' } } } };
  const writers = await pair(JSON.stringify(source));
  try {
    const changed = await both(writers, 'divlet_patch', { frameId: 'index', expectedVersion: 1, patch: { nodes: { instance: { descendants: { content: { style: { padding: '4px' } } } } } } });
    assert.equal(changed.ok, true);
    for (const runtime of [writers.node, writers.browser]) {
      const style = () => Object.entries(runtime.documents.get('index').document.nodes.instance.descendants.content.style);
      await runtime.undo(); assert.deepEqual(style(), [['padding', null], ['color', 'red']]);
      await runtime.redo(); assert.deepEqual(style(), [['padding', '4px'], ['color', 'red']]);
    }
    sameState(writers, 'stored-null style history');
  } finally { await writers.close(); }
});

test('node removal history restores opaque null data exactly in both writers', async () => {
  const source = JSON.parse(editable), nodes = source.frames[0].nodes;
  nodes.content.reusable = true; nodes.root.children = ['content', 'instance'];
  nodes.instance = { id: 'instance', type: 'ref', ref: 'index/content', metadata: { literal: null, nested: { value: null }, array: [null, { value: null }] }, descendants: { content: { style: { padding: null, color: 'red' }, attrs: { title: null } } } };
  const writers = await pair(JSON.stringify(source));
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const original = structuredClone(runtime.documents.get('index').document.nodes.instance);
      const point = runtime.historyHead().pointId;
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { root: { children: ['content'] }, instance: null } } });
      const removedPoint = runtime.historyHead().pointId;
      for (let iteration = 0; iteration < 2; iteration++) {
        await runtime.undo();
        assert.deepEqual(runtime.documents.get('index').document.nodes.instance, original, 'node creation during replay must retain null data, not treat it as a patch deletion');
        assert.equal(runtime.historyHead().pointId, point);
        await runtime.redo();
        assert.equal(Object.hasOwn(runtime.documents.get('index').document.nodes, 'instance'), false);
        assert.equal(runtime.historyHead().pointId, removedPoint);
      }
      await runtime.undo();
      const serialized = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source();
      assert.deepEqual(JSON.parse(serialized).frames[0].nodes.instance, original);
    }
    sameState(writers, 'exact node lifecycle history');
  } finally { await writers.close(); }
});

test('node lifecycle Undo refuses later node edits without moving either writer', async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { root: { children: ['content', 'added'] }, added: { id: 'added', type: 'text', content: 'Created' } } } });
      await runtime.patch({ documentId: 'index', expectedVersion: 2, undoable: false, patch: { nodes: { added: { content: 'Later' } } } });
      const before = historyState(runtime), text = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), writes = writers.stored.length;
      await assert.rejects(runtime.undo(), { code: 'CANNOT_UNDO' });
      assert.deepEqual(historyState(runtime), before);
      assert.equal(runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), text);
      assert.equal(writers.stored.length, writes);
    }
    sameState(writers, 'node lifecycle conflict');
  } finally { await writers.close(); }
});

test('retained-node nullable history restores data without blocking disjoint later edits', async () => {
  const source = JSON.parse(editable), frame = source.frames[0], nodes = frame.nodes;
  frame.metadata = { literal: null, nested: { 'dot/slash.key': null }, array: [null, { value: null }] };
  nodes.label.metadata = { literal: null };
  nodes.content.reusable = true; nodes.root.children = ['content', 'instance'];
  nodes.instance = { id: 'instance', type: 'ref', ref: 'index/content', descendants: { content: { attrs: { title: null }, metadata: { literal: null } } } };
  const writers = await pair(JSON.stringify(source));
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const original = structuredClone(runtime.documents.get('index').document);
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { metadata: { literal: null, nested: { 'dot/slash.key': 'Changed' } }, nodes: { label: { metadata: { literal: 'Changed' } }, instance: { descendants: { content: { attrs: { title: 'Changed' }, metadata: { literal: 'Changed' } } } } } } });
      const changed = structuredClone(runtime.documents.get('index').document);
      await runtime.patch({ documentId: 'index', expectedVersion: 2, undoable: false, patch: { metadata: { later: 'retained' }, nodes: { label: { metadata: { later: 'retained' } } } } });
      for (let iteration = 0; iteration < 2; iteration++) {
        await runtime.undo();
        const restored = runtime.documents.get('index').document;
        assert.deepEqual(restored.metadata, { ...original.metadata, later: 'retained' });
        assert.deepEqual(restored.nodes.label.metadata, { ...original.nodes.label.metadata, later: 'retained' });
        assert.deepEqual(restored.nodes.instance, original.nodes.instance);
        await runtime.redo();
        const redone = runtime.documents.get('index').document;
        assert.deepEqual(redone.metadata, { ...changed.metadata, later: 'retained' });
        assert.deepEqual(redone.nodes.label.metadata, { ...changed.nodes.label.metadata, later: 'retained' });
        assert.deepEqual(redone.nodes.instance, changed.nodes.instance);
      }
      await runtime.undo();
      const serialized = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source();
      assert.deepEqual(JSON.parse(serialized).frames[0].nodes.instance, original.nodes.instance);
    }
    sameState(writers, 'retained-node nullable history');
  } finally { await writers.close(); }
});

test('project nullable metadata history preserves exact data, disjoint edits and refusal authority', async () => {
  const source = JSON.parse(editable);
  source.metadata = { literal: null, nested: { value: null }, toString: null, array: [null, { value: null }] };
  const writers = await pair(JSON.stringify(source));
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const original = structuredClone(runtime.settings.metadata), point = runtime.historyHead().pointId;
      await runtime.patchProject({ expectedVersion: runtime.settings.version, patch: { metadata: { literal: 'Changed', nested: { value: null }, toString: 'Changed' } } });
      const changed = structuredClone(runtime.settings.metadata), changedPoint = runtime.historyHead().pointId;
      for (let iteration = 0; iteration < 2; iteration++) {
        await runtime.undo(); assert.deepEqual(runtime.settings.metadata, original); assert.equal(runtime.historyHead().pointId, point);
        await runtime.redo(); assert.deepEqual(runtime.settings.metadata, changed); assert.equal(runtime.historyHead().pointId, changedPoint);
      }
      await runtime.patchProject({ expectedVersion: runtime.settings.version, undoable: false, patch: { metadata: { sibling: 'retained' } } });
      await runtime.undo(); assert.deepEqual(runtime.settings.metadata, { ...original, sibling: 'retained' });
      const serialized = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source();
      assert.deepEqual(JSON.parse(serialized).metadata, { ...original, sibling: 'retained' });
      await runtime.redo(); assert.deepEqual(runtime.settings.metadata, { ...changed, sibling: 'retained' });
      await runtime.patchProject({ expectedVersion: runtime.settings.version, undoable: false, patch: { metadata: { literal: 'Later' } } });
      const before = historyState(runtime), text = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), writes = writers.stored.length;
      await assert.rejects(runtime.undo(), { code: 'CANNOT_UNDO' });
      assert.deepEqual(historyState(runtime), before);
      assert.equal(runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), text);
      assert.equal(writers.stored.length, writes);
    }
    sameState(writers, 'project nullable history');
  } finally { await writers.close(); }
});

for (const phase of ['edit', 'traversal']) for (const refused of [false, true]) test(`accepted history commits wait for ${phase} persistence (${refused ? 'refusal' : 'success'})`, async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const baseline = runtime.historyHead().pointId;
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { name: 'First' } });
      await runtime.patch({ documentId: 'index', expectedVersion: 2, patch: { name: 'Second' } });
      await runtime.undo();
      const before = historyState(runtime), undo = runtime.undoStack, redo = runtime.redoStack, writes = writers.stored.length;
      const source = runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source();
      const persist = runtime.persist.bind(runtime), error = new Error('refused before persistence');
      let release, entered, calls = 0;
      const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
      runtime.persist = async (...args) => { calls++; entered(); await gate; if (refused) throw error; return persist(...args); };
      const pending = (phase === 'edit'
        ? runtime.patch({ documentId: 'index', expectedVersion: runtime.getEntry('index').document.version, patch: { name: 'Branch' } })
        : runtime.undo()).then(value => ({ ok: true, value }), error => ({ ok: false, error }));
      try {
        await started;
        assert.deepEqual(historyState(runtime), before, 'a prepared candidate has no accepted stack or point authority');
        assert.equal(runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), source);
        assert.equal(writers.stored.length, writes);
        release(); const result = await pending;
        assert.equal(calls, 1, 'one candidate has one persistence boundary');
        assert.equal(result.ok, !refused);
        assert.equal(runtime.undoStack, undo); assert.equal(runtime.redoStack, redo);
        if (refused) {
          assert.equal(result.error, error);
          assert.deepEqual(historyState(runtime), before);
          assert.equal(runtime === writers.node ? await fs.readFile(runtime.projectPath, 'utf8') : runtime.source(), source);
          assert.equal(writers.stored.length, writes);
        } else {
          assert.equal(runtime.revision, before.revision + 1);
          assert.equal(undo.length, phase === 'edit' ? before.undo.length + 1 : before.undo.length - 1);
          assert.equal(redo.length, phase === 'edit' ? 0 : before.redo.length + 1);
          if (phase === 'traversal') assert.equal(runtime.historyHead().pointId, baseline);
          else assert.notEqual(runtime.historyHead().pointId, before.timeline.current);
          assert.equal(writers.stored.length, writes + (runtime === writers.browser ? 1 : 0));
        }
      } finally { release(); await pending; runtime.persist = persist; }
    }
    sameState(writers, `${phase} persistence ${refused ? 'refusal' : 'success'}`);
  } finally { await writers.close(); }
});

test('opt-in native text refusal does not silently replace draft readers or touch accepted writers', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'divlet-draft-json-'));
  const file = path.join(directory, 'draft.divlet');
  const source = '{"schemaVersion":1,"metadata":{"choice":"old","choice":"draft","zero":-0},"frames":[]}';
  let node, browser;
  const persisted = [];
  try {
    await fs.writeFile(file, source);
    node = await openRuntime({ file, watch: false, createDemo: false });
    browser = await BrowserRuntime.open({ source, file: 'draft.divlet', projectId: 'draft', persist: text => persisted.push(text) });
    const acceptedDisk = await fs.readFile(file, 'utf8');
    assert.equal(acceptedDisk, source, 'opening retains duplicate-key evidence until explicit profile conversion');
    assert.throws(() => parseNativeJson(source, { bytes: 1024, nesting: 8 }), { code: 'INVALID_JSON' });
    for (const runtime of [node, browser]) {
      assert.deepEqual(runtime.settings.metadata, { choice: 'draft', zero: -0 }, 'draft text readers remain unchanged until coherent cutover');
      assert.equal(runtime.revision, 1);
      assert.equal(runtime.history.length, 0);
    }
    assert.equal(await fs.readFile(file, 'utf8'), acceptedDisk, 'decoder refusal causes no additional disk publication');
    assert.deepEqual(persisted, [], 'refusal never publishes a browser candidate');
  } finally {
    await node?.close(); await browser?.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the browser writer opens a project exactly as the Node runtime renders it', async () => {
  const writers = await pair();
  try {
    sameState(writers, 'open');
    const read = await both(writers, 'divlet_read', {});
    assert.deepEqual(read.browser.documents, read.node.documents.map(({ id, name, version, artboard, instances, components, usesFramesOf, componentUses, usedBy, metadata }) => JSON.parse(JSON.stringify({ id, name, version, artboard, instances, components, usesFramesOf, componentUses, usedBy, metadata }))));
    assert.equal(writers.browser.source(), landing, 'the serialized project is the source it opened');
  } finally { await writers.close(); }
});

test('patches, structural edits, components, frames, refusals and history agree step by step', async () => {
  const writers = await pair(editable);
  try {
    const step = async (label, name, args, error) => {
      const result = await both(writers, name, args);
      assert.equal(result.ok, !error, `${label}: expected ${error ?? 'success'}, received ${result.code ?? 'success'}`);
      if (error) assert.equal(result.code, error, label);
      else assert.deepEqual(pick(result.browser, RESULT), pick(result.node, RESULT), `${label}: result`);
      sameState(writers, label);
      return result;
    };
    const frame = 'index';
    const v = () => writers.node.documents.get(frame).document.version;
    await step('text patch', 'divlet_patch', { frameId: frame, expectedVersion: v(), label: 'retitle', patch: { nodes: { 'label': { content: 'divlet in a browser' }, 'mark': { style: { color: 'rgb(200, 0, 0)' } } } } });
    const stale = await step('stale patch', 'divlet_patch', { frameId: frame, expectedVersion: 1, patch: { name: 'x' } }, 'REVISION_CONFLICT');
    assert.equal(stale.code, 'REVISION_CONFLICT');
    await step('no-op patch', 'divlet_patch', { frameId: frame, expectedVersion: v(), patch: { nodes: { 'label': { content: 'divlet in a browser' } } } });
    await step('insert', 'divlet_edit', { frameId: frame, expectedVersion: v(), op: { type: 'insert', parentId: 'content', index: 0, spec: { tag: 'p', className: 'eyebrow', text: 'Inserted from both writers' } } });
    await step('html insert', 'divlet_edit', { frameId: frame, expectedVersion: v(), op: { type: 'insert', parentId: 'content', index: 1, html: '<span class="pill" onclick="evil()">Safe <b>bold</b></span><script>alert(1)</script>' } });
    const inserted = writers.node.documents.get(frame).document.nodes['content'].children[0];
    await step('move', 'divlet_edit', { frameId: frame, expectedVersion: v(), op: { type: 'move', id: inserted, parentId: 'content', index: 2 } });
    await step('wrap', 'divlet_edit', { frameId: frame, expectedVersion: v(), op: { type: 'wrap', ids: [inserted] } });
    await step('bad op', 'divlet_edit', { frameId: frame, expectedVersion: v(), op: { type: 'remove', id: 'missing-node' } }, 'NOT_FOUND');
    await step('component', 'divlet_patch', { frameId: frame, expectedVersion: v(), patch: { nodes: { 'mark': { reusable: true } } } });
    await step('new frame', 'divlet_frame_manage', { action: 'create', name: 'Phone', width: 390, height: 844 });
    await step('instance', 'divlet_edit', { frameId: 'phone', expectedVersion: 1, op: { type: 'insert', parentId: 'root', spec: { ref: 'index/mark' } } });
    await step('component edit rerenders dependents', 'divlet_patch', { frameId: frame, expectedVersion: v(), patch: { nodes: { 'label': { content: 'shared mark' } } } });
    await step('delete in use', 'divlet_frame_manage', { action: 'delete', frameId: frame, expectedVersion: v() }, 'COMPONENT_IN_USE');
    await step('duplicate', 'divlet_frame_manage', { action: 'duplicate', frameId: 'phone', expectedVersion: writers.node.documents.get('phone').document.version, width: 768 });
    await step('project tokens', 'divlet_patch', { expectedVersion: writers.node.settings.version, patch: { tokens: { '--brand': '#5b5bf0' }, css: ':root { --gap: 12px; }' } });
    await step('undo project', 'divlet_undo', {});
    await step('undo duplicate', 'divlet_undo', {});
    await step('redo duplicate', 'divlet_undo', { redo: true });
    await step('undo frame-scoped', 'divlet_undo', { frameId: frame });
    await step('mark', 'divlet_mark', { frameId: frame, nodeIds: ['content'], note: 'checking parity' });
    await step('mark unknown', 'divlet_mark', { frameId: frame, nodeIds: ['nope'] }, 'NOT_FOUND');
    await step('read nodes', 'divlet_read', { view: 'nodes', frameId: frame, query: 'shared', limit: 5 });
    const components = await both(writers, 'divlet_read', { view: 'components' });
    assert.deepEqual(components.browser, components.node);
    const history = await both(writers, 'divlet_read', { view: 'history', since: 2 });
    assert.deepEqual(history.browser.changes.map(change => change.summary), history.node.changes.map(change => change.summary.replace(' (its files are in divlet/.trash)', '')));
    assert.equal(history.browser.timeline.points.length, history.node.timeline.points.length);
    const frameRead = await both(writers, 'divlet_read', { view: 'frame', frameId: 'phone' });
    assert.deepEqual(frameRead.browser, frameRead.node);
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'), 'both writers serialize the same project');
    assert.equal(writers.stored.at(-1), writers.browser.source(), 'every accepted change reached the persistence callback');
  } finally { await writers.close(); }
});

test('shared replay keeps multi-step traversal atomic and preserves both writers on a late conflict', async () => {
  const writers = await pair(editable);
  try {
    const runtimes = [writers.node, writers.browser];
    const initialPoints = runtimes.map(runtime => runtime.historyHead().pointId);
    for (const runtime of runtimes) {
      await runtime.patch({ documentId: 'index', expectedVersion: runtime.getEntry('index').document.version, patch: { nodes: { 'label': { content: 'Grouped text' } } } });
      await runtime.patchProject({ expectedVersion: runtime.settings.version, patch: { name: 'Grouped project' } });
    }
    sameState(writers, 'two independent history groups');
    const endpoints = runtimes.map(runtime => runtime.historyHead().pointId);
    let stored = writers.stored.length;
    for (const runtime of runtimes) await runtime.undo({ steps: 2 });
    assert.equal(writers.stored.length, stored + 1, 'one browser persistence callback for the full traversal');
    assert.deepEqual(runtimes.map(runtime => runtime.historyHead().pointId), initialPoints);
    sameState(writers, 'multi-step Undo');
    stored = writers.stored.length;
    for (const runtime of runtimes) await runtime.redo({ steps: 2 });
    assert.equal(writers.stored.length, stored + 1);
    assert.deepEqual(runtimes.map(runtime => runtime.historyHead().pointId), endpoints);
    sameState(writers, 'multi-step Redo');
    for (const runtime of runtimes) await runtime.patch({ documentId: 'index', expectedVersion: runtime.getEntry('index').document.version, patch: { nodes: { 'label': { content: 'Later overlapping content' } } }, undoable: false });
    const before = runtimes.map(historyState), disk = await fs.readFile(writers.node.projectPath, 'utf8'), browserSource = writers.browser.source();
    stored = writers.stored.length;
    for (let i = 0; i < runtimes.length; i++) {
      await assert.rejects(runtimes[i].undo({ steps: 2 }), error => error.code === 'CANNOT_UNDO' && /Later changes touched the same content/.test(error.message));
      assert.deepEqual(historyState(runtimes[i]), before[i], 'the candidate project-field prefix does not become accepted or move stack/point authority');
    }
    assert.equal(writers.stored.length, stored);
    assert.equal(writers.browser.source(), browserSource);
    assert.equal(await fs.readFile(writers.node.projectPath, 'utf8'), disk);
    sameState(writers, 'refused multi-step traversal');
  } finally { await writers.close(); }
});

test('shared navigation validates before reading and resolves current points only inside each writer queue', async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const base = runtime.historyHead().pointId;
      const read = runtime.readTimeline.bind(runtime);
      let reads = 0;
      runtime.readTimeline = () => { reads++; return read(); };
      try {
        for (const options of [undefined, null, {}, { pointId: 1, expectedPoint: base }, { pointId: base, expectedPoint: '' }]) await assert.rejects(runtime.navigateHistory(options), { code: 'INVALID_QUERY' });
        assert.equal(reads, 0, 'malformed addresses refuse before reading a timeline');
      } finally { runtime.readTimeline = read; }
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { label: { content: 'First' } } } });
      await runtime.patch({ documentId: 'index', expectedVersion: 2, patch: { nodes: { label: { content: 'Second' } } } });
      const target = runtime.historyHead().pointId;
      const replay = runtime._replay.bind(runtime);
      let replays = 0;
      runtime._replay = (...args) => { replays++; return replay(...args); };
      try {
        const back = await runtime.navigateHistory({ pointId: base, expectedPoint: target, actor: 'navigator' });
        assert.equal(back.changed, true); assert.equal(back.pointId, base); assert.equal(replays, 1);
        assert.equal(runtime.getEntry('index').document.nodes.label.content, 'Editable text');
        assert.equal(runtime.history.at(-1).actor, 'navigator', 'actor remains a writer concern');
        const beforeNoOp = historyState(runtime);
        assert.equal((await runtime.navigateHistory({ pointId: base, expectedPoint: base })).changed, false);
        assert.equal(replays, 1); assert.deepEqual(historyState(runtime), beforeNoOp);
        const forward = await runtime.navigateHistory({ pointId: target, expectedPoint: base });
        assert.equal(forward.changed, true); assert.equal(forward.pointId, target); assert.equal(replays, 2);
        assert.equal(runtime.getEntry('index').document.nodes.label.content, 'Second');
        const beforeRefusal = historyState(runtime);
        await assert.rejects(runtime.navigateHistory({ pointId: target, expectedPoint: base }), { code: 'HISTORY_CONFLICT' });
        await assert.rejects(runtime.navigateHistory({ pointId: 'missing', expectedPoint: target }), { code: 'HISTORY_POINT_UNAVAILABLE' });
        assert.equal(replays, 2); assert.deepEqual(historyState(runtime), beforeRefusal);
        // Queue a real edit first. A navigation planned before queue admission would consume the stale read point.
        const pending = runtime.patch({ documentId: 'index', expectedVersion: runtime.getEntry('index').document.version, patch: { name: 'Queued later' } });
        const accepted = runtime.enqueue(() => historyState(runtime));
        const stale = runtime.navigateHistory({ pointId: base, expectedPoint: target });
        const beforeNavigation = await accepted;
        await assert.rejects(stale, { code: 'HISTORY_CONFLICT' }); await pending;
        assert.equal(replays, 2); assert.deepEqual(historyState(runtime), beforeNavigation);
        assert.equal(runtime.getEntry('index').document.name, 'Queued later');
      } finally { runtime._replay = replay; }
    }
    sameState(writers, 'queued navigation/refusal parity');
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'));
  } finally { await writers.close(); }
});

test('direct Undo and Redo queued before an edit commits observe the accepted history in execution order', async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const base = runtime.historyHead().pointId, gate = await holdQueue(runtime);
      try {
        const edit = runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { label: { content: 'Queued edit' } } } });
        const edited = runtime.enqueue(() => historyState(runtime));
        const undo = runtime.undo();
        const undone = runtime.enqueue(() => historyState(runtime));
        const redo = runtime.redo();
        const redone = runtime.enqueue(() => historyState(runtime));
        gate.release();
        await Promise.all([gate.done, edit, undo, redo]);
        const [afterEdit, afterUndo, afterRedo] = await Promise.all([edited, undone, redone]);
        assert.equal(snapshotText(afterEdit), 'Queued edit');
        assert.equal(afterEdit.undo.length, 1); assert.equal(afterEdit.redo.length, 0);
        assert.equal(snapshotText(afterUndo), 'Editable text');
        assert.equal(afterUndo.timeline.current, base); assert.equal(afterUndo.undo.length, 0);
        assert.deepEqual(afterUndo.redo, afterEdit.undo, 'the whole accepted group moves to the active Redo stack');
        assert.equal(snapshotText(afterRedo), 'Queued edit');
        assert.equal(afterRedo.timeline.current, afterEdit.timeline.current);
        assert.deepEqual(afterRedo.undo, afterEdit.undo); assert.equal(afterRedo.redo.length, 0);
      } finally { gate.release(); await gate.done; }
    }
    sameState(writers, 'queued edit/Undo/Redo');
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'));
  } finally { await writers.close(); }
});

test('direct Redo queued behind a branch edit cannot consume the discarded future', async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { label: { content: 'Discarded future' } } } });
      const future = runtime.historyHead().pointId;
      await runtime.undo();
      assert.equal(runtime.redoStack.length, 1);
      const gate = await holdQueue(runtime);
      try {
        const edit = runtime.patch({ documentId: 'index', expectedVersion: runtime.getEntry('index').document.version, patch: { nodes: { label: { content: 'New branch' } } } });
        const edited = runtime.enqueue(() => historyState(runtime));
        const redo = outcome(runtime.redo());
        const refused = runtime.enqueue(() => historyState(runtime));
        gate.release();
        await Promise.all([gate.done, edit]);
        const accepted = await edited;
        assert.deepEqual(await redo, { ok: false, code: 'NOTHING_TO_UNDO' });
        assert.deepEqual(await refused, accepted, 'refusal leaves the new branch model, source revision, full stacks and point authority intact');
        assert.equal(snapshotText(accepted), 'New branch'); assert.equal(accepted.redo.length, 0);
        assert.equal(accepted.timeline.points.some(point => point.id === future), false);
      } finally { gate.release(); await gate.done; }
    }
    sameState(writers, 'queued branch/Redo refusal');
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'));
  } finally { await writers.close(); }
});

test('direct history queued behind a refused edit uses the last accepted group without a failed prefix', async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      await runtime.patch({ documentId: 'index', expectedVersion: 1, patch: { nodes: { label: { content: 'Accepted group' } } } });
      const before = historyState(runtime), gate = await holdQueue(runtime);
      try {
        const edit = outcome(runtime.patch({ documentId: 'index', expectedVersion: 2, patch: { nodes: { root: { children: ['missing'] } } } }));
        const failed = runtime.enqueue(() => historyState(runtime));
        const undo = runtime.undo({ documentId: 'index' });
        const undone = runtime.enqueue(() => historyState(runtime));
        const redo = runtime.redo({ documentId: 'index' });
        const redone = runtime.enqueue(() => historyState(runtime));
        gate.release();
        await Promise.all([gate.done, undo, redo]);
        assert.deepEqual(await edit, { ok: false, code: 'INVALID_DOCUMENT' });
        assert.deepEqual(await failed, before, 'the refused edit neither records nor consumes a group');
        assert.equal(snapshotText(await undone), 'Editable text');
        const after = await redone;
        assert.equal(snapshotText(after), 'Accepted group');
        assert.equal(after.timeline.current, before.timeline.current);
        assert.deepEqual(after.undo, before.undo); assert.equal(after.redo.length, 0);
      } finally { gate.release(); await gate.done; }
    }
    sameState(writers, 'queued invalid edit/history');
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'));
  } finally { await writers.close(); }
});

for (const scope of ['frame', 'project']) test(`required ${scope} patch admission agrees through direct/tool paths, no-ops and queued stale reads`, async () => {
  const writers = await pair(editable);
  try {
    for (const runtime of [writers.node, writers.browser]) {
      const target = () => scope === 'frame' ? runtime.getEntry('index').document : runtime.settings;
      const call = (expectedVersion, patch, tool = false, extra = {}) => tool
        ? runOnRuntime('divlet_patch', { ...(scope === 'frame' ? { frameId: 'index' } : {}), expectedVersion, patch, ...extra }, runtime)
        : scope === 'frame' ? runtime.patch({ documentId: 'index', expectedVersion, patch, ...extra }) : runtime.patchProject({ expectedVersion, patch });
      const source = () => runtime === writers.node ? fs.readFile(runtime.projectPath, 'utf8') : Promise.resolve(runtime.source());
      const persist = runtime.persist.bind(runtime);
      let writes = 0;
      runtime.persist = (...args) => { writes++; return persist(...args); };
      try {
        const before = historyState(runtime), bytes = await source();
        const noop = { name: target().name }, invalid = scope === 'frame' ? { nodes: { root: { children: ['missing'] } } } : { name: 1 };
        for (const tool of [false, true]) for (const version of [undefined, null, false, 0, '1', 1.5, 2]) for (const patch of [noop, invalid]) {
          await assert.rejects(call(version, patch, tool), error => error.code === 'REVISION_CONFLICT' && error.details.actualVersion === 1);
          assert.deepEqual(historyState(runtime), before);
          assert.equal(await source(), bytes, 'each refusal retains serialized source at its boundary');
        }
        assert.equal(writes, 0);
        if (scope === 'frame') {
          for (const tool of [false, true]) {
            const result = await call(1, noop, tool);
            assert.equal(result.saved, false); assert.equal(result.seq, null); assert.equal(result.version, 1);
          }
          const staleRender = runtime.getEntry('index').render + 1;
          await assert.rejects(call(0, invalid, false, { expectedRender: staleRender }), { code: 'REVISION_CONFLICT' });
          await assert.rejects(call(1, invalid, false, { expectedRender: staleRender }), { code: 'RENDER_CONFLICT' });
          assert.deepEqual(historyState(runtime), before); assert.equal(await source(), bytes); assert.equal(writes, 0);
        }
        const acceptedPatch = scope === 'frame' ? { nodes: { label: { content: 'Accepted patch' } } } : { metadata: { proof: 'Accepted patch' } };
        await call(1, acceptedPatch);
        const accepted = historyState(runtime), acceptedBytes = await source();
        await assert.rejects(call(1, acceptedPatch, true), { code: 'REVISION_CONFLICT' });
        assert.deepEqual(historyState(runtime), accepted); assert.equal(await source(), acceptedBytes); assert.equal(writes, 1);
        const gate = await holdQueue(runtime);
        try {
          const version = target().version;
          const queuedPatch = scope === 'frame' ? { nodes: { label: { content: 'Queued patch' } } } : { metadata: { proof: 'Queued patch' } };
          const first = call(version, queuedPatch);
          const committed = runtime.enqueue(async () => ({ state: historyState(runtime), source: await source() }));
          const stale = outcome(call(version, queuedPatch, true));
          const refused = runtime.enqueue(async () => ({ state: historyState(runtime), source: await source() }));
          gate.release(); await first;
          assert.deepEqual(await stale, { ok: false, code: 'REVISION_CONFLICT' });
          assert.deepEqual(await refused, await committed, 'the queued stale no-op cannot consume revision, source or history authority');
          assert.equal(writes, 2);
        } finally { gate.release(); await gate.done; }
      } finally { runtime.persist = persist; }
    }
    sameState(writers, `${scope} required-version admission`);
    assert.equal(writers.browser.source(), await fs.readFile(writers.node.projectPath, 'utf8'));
  } finally { await writers.close(); }
});

test('the browser writer refuses what only the Node host can do, without changing state', async () => {
  const writers = await pair();
  try {
    const before = writers.browser.source();
    for (const name of ['divlet_open', 'open_divlet', 'create_frame', 'unknown']) await assert.rejects(writers.browser.callTool(name, {}), error => error.code === 'UNKNOWN_TOOL');
    assert.deepEqual(await writers.browser.callTool('read_divlet', {}), await writers.browser.callTool('divlet_read', {}));
    await assert.rejects(runOnRuntime('divlet_patch', { expectedVersion: 1, patch: { assets: { 'logo.png': 'data:image/png;base64,iVBORw0KGgo=' } } }, writers.browser), error => error.code === 'ASSETS_UNAVAILABLE');
    await assert.rejects(runOnRuntime('divlet_read', { view: 'site' }, writers.browser), error => error.code === 'NO_SITE');
    assert.equal(writers.browser.source(), before);
    assert.deepEqual(writers.browser.tools().map(tool => tool.name), ['divlet_read', 'divlet_patch', 'divlet_edit', 'divlet_frame_manage', 'divlet_undo', 'divlet_mark']);
  } finally { await writers.close(); }
});

test('a failing store keeps the accepted change and reports a diagnostic', async () => {
  const browser = await BrowserRuntime.open({ source: landing, file: 'landing.divlet', projectId: 'p', compiler: engine, persist: () => { throw new Error('quota exceeded'); } });
  const version = browser.read({ view: 'document', documentId: 'index' }).version;
  const result = await browser.callTool('patch_divlet', { frameId: 'index', expectedVersion: version, patch: { name: 'Renamed' } });
  assert.equal(result.version, version + 1);
  assert.deepEqual(browser.info().diagnostics.map(item => item.code), ['STORAGE_FAILED']);
  await browser.close();
});

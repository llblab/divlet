// The shared contract is the one place tool semantics, parameters and result shaping live; these tests pin the parts a second
// host depends on: one tool list, both schema renderings agreeing, the agent vocabulary, and the board registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { Type } from 'typebox';
import {
  LARGE_FRAME_BYTES, MAX_AGENT_CHANGED_IDS, S, compactComponents, compactEditResult, compactProject, declaredFontFamilies, forAgent, inputSchema, nullable, openView, optional,
  createSession, outlineOf, propertySchema, runOnRuntime, shapePreview, toTypeBox, toolByName, toolContent, toolList, toolNames,
} from '../lib/contract.ts';
import { openRuntime } from '../lib/runtime.js';
import { BrowserRuntime } from '../lib/browser-runtime.ts';
import { findBoard, listBoards, registerBoard, unregisterBoard } from '../lib/boards.ts';

test('one tool list, and every tool is described once', () => {
  assert.deepEqual(toolList().map(tool => tool.name), ['divlet_open', 'divlet_read', 'divlet_patch', 'divlet_edit', 'divlet_frame_manage', 'divlet_undo', 'divlet_mark']);
  assert.equal(toolList({ hidden: true }).length, toolList().length + 1, 'the internal create_frame tool stays out of host listings');
  for (const tool of toolList()) {
    assert.ok(tool.description.length > 40, `${tool.name} has a real description`);
    assert.equal(tool.title.length > 0, true);
    assert.equal(typeof tool.parameters, 'object');
  }
  assert.equal(toolNames.has('create_frame'), true);
});

test('legacy names resolve to the canonical operations without doubling the default tool list', async () => {
  const aliases = { open_divlet: 'divlet_open', read_divlet: 'divlet_read', patch_divlet: 'divlet_patch', edit_divlet: 'divlet_edit', frame_divlet: 'divlet_frame_manage', undo_divlet: 'divlet_undo', mark_divlet: 'divlet_mark' };
  assert.equal(toolList({ aliases: true }).length, 14);
  for (const [legacy, canonical] of Object.entries(aliases)) {
    assert.equal(toolByName.get(legacy), toolByName.get(canonical), legacy);
    assert.equal(toolNames.has(legacy), true);
    const advertised = toolList({ aliases: true }).find(tool => tool.name === legacy);
    assert.match(advertised.description, new RegExp('Compatibility alias for ' + canonical));
    assert.equal(advertised.parameters, toolByName.get(canonical).parameters);
  }
  const runtime = { patch: async args => args };
  const args = { frameId: 'one', expectedVersion: 1, patch: { name: 'x' } };
  assert.deepEqual(await runOnRuntime('patch_divlet', args, runtime), await runOnRuntime('divlet_patch', args, runtime));
  await assert.rejects(() => runOnRuntime('open_divlet', {}, runtime), { code: 'UNKNOWN_TOOL' });
});

test('new sessions attach to legacy-only live boards using their original wire names', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'divlet-legacy-board-'));
  const previous = process.env.PI_DIVLET_STATE_DIR;
  process.env.PI_DIVLET_STATE_DIR = path.join(root, 'state');
  const file = path.join(root, 'project.divlet');
  await writeFile(file, '{}');
  const info = { projectId: 'legacy-owner', project: { file }, documents: [] };
  const calls = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify(info));
    let text = '';
    for await (const chunk of req) text += chunk;
    const request = JSON.parse(text);
    calls.push(request);
    if (request.name !== 'read_divlet') { res.statusCode = 400; return res.end(JSON.stringify({ error: 'UNKNOWN_TOOL' })); }
    res.end(JSON.stringify({ result: { legacyOwner: true } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const board = await registerBoard({ file, url: `http://127.0.0.1:${server.address().port}/token/`, projectId: info.projectId });
  const session = createSession({ cwd: root, openBoard: () => { throw new Error('must attach, not start a second writer'); } });
  t.after(async () => {
    await session.close();
    await unregisterBoard({ file, url: board.url });
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.PI_DIVLET_STATE_DIR; else process.env.PI_DIVLET_STATE_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  await session.call('divlet_open');
  assert.deepEqual(await session.call('divlet_read'), { legacyOwner: true });
  assert.deepEqual(await session.call('read_divlet'), { legacyOwner: true });
  assert.deepEqual(calls.map(call => call.name), ['read_divlet', 'read_divlet']);
});

test('the JSON Schema and the TypeBox rendering come from the same parameters', () => {
  const patch = toolList().find(tool => tool.name === 'divlet_patch');
  const json = inputSchema(patch);
  assert.deepEqual([...json.required].sort(), ['expectedVersion', 'patch']);
  assert.equal(json.properties.patch.type, 'object');
  assert.equal(json.properties.patch.additionalProperties, false);
  assert.deepEqual(json.properties.patch.properties.name, { anyOf: [{ type: 'string' }, { type: 'null' }] });
  assert.equal(json.properties.patch.properties.tokens.type, 'object');
  assert.equal(json.properties.patch.properties.tokens.additionalProperties, true, 'a token map is free-form');

  const types = toTypeBox({ expectedVersion: S.integer({ minimum: 1 }), view: optional(S.oneOf(['frame', 'nodes'])), ids: optional(S.array(S.string(), { maxItems: 3 })) }, Type);
  assert.equal(types.type, 'object');
  assert.deepEqual([...types.required], ['expectedVersion']);
  assert.equal(types.properties.view.anyOf[1].const, 'nodes');

  // The same schema, both ways: required names and parameter descriptions agree for every tool.
  for (const tool of toolList()) {
    const jsonSchema = inputSchema(tool);
    const typeSchema = toTypeBox(tool.parameters, Type);
    const jsonRequired = new Set(jsonSchema.required ?? []);
    const typeRequired = new Set(typeSchema.required ?? []);
    assert.deepEqual([...typeRequired].sort(), [...jsonRequired].sort(), `${tool.name}: required parameters agree`);
    for (const [key, prop] of Object.entries(jsonSchema.properties ?? {})) {
      if (prop.description) assert.equal(typeSchema.properties[key]?.description, prop.description, `${tool.name}.${key}: TypeBox preserves description`);
    }
  }
  const patchTypeBox = toTypeBox(patch.parameters, Type);
  assert.match(patchTypeBox.properties.patch.properties.head.description, /description.*icon/i, 'head description survives TypeBox rendering');
  assert.match(patchTypeBox.properties.patch.properties.tokens.description, /CSS custom properties/i, 'object/record description survives TypeBox rendering');
  assert.match(patchTypeBox.properties.patch.properties.assets.description, /Data-URL/i, 'union description survives TypeBox rendering');
  assert.equal(propertySchema(nullable(S.string())).anyOf.length, 2);
});

test('results are in the agent vocabulary, and nothing but data crosses the contract', async () => {
  const state = {
    url: 'http://127.0.0.1:1/x/',
    project: { file: '/p/project.divlet', version: 3, tokens: { '--font-mono': '"JetBrains Mono", monospace' }, css: '@font-face { font-family: "Atmo Sans"; src: url("asset:fonts/atmo.woff2"); }' },
    documents: [{ id: 'one', name: 'One', version: 2, artboard: { x: 0, y: 0, width: 100, height: 100 }, modelPath: '/p/project.divlet', htmlPath: '/p/.divlet/p/one.html', uses: [], usedBy: [] }],
    agent: { connected: true, busy: false, controls: { model: { value: 'm', options: [{ id: 'm', label: 'm' }] } } },
    clientPlugins: [{ id: 'tailwind' }], stateVersion: 7, selection: { ids: [] },
  };
  const compact = compactProject(state);
  assert.equal(compact.documents[0].htmlPath, undefined, 'generated-file paths are dropped');
  assert.equal(compact.clientPlugins, undefined);
  assert.equal(compact.agent.controls, undefined, 'user-only host controls stay out of agent project reads');
  assert.equal(compact.agent.connected, true);
  assert.deepEqual(compact.project.fonts, ['Atmo Sans', 'JetBrains Mono']);
  assert.deepEqual(declaredFontFamilies({}), []);
  assert.equal(compact.project.file, '/p/project.divlet', 'the project file stays: a client opens it');
  const smallEdit = { ids: ['card'], changedNodeIds: ['root', 'card'] };
  assert.deepEqual(compactEditResult(smallEdit), smallEdit);
  const largeChanged = Array.from({ length: 80 }, (_, n) => `span-${n}`);
  const trimmed = compactEditResult({ ids: ['state-1'], changedNodeIds: largeChanged });
  assert.equal(trimmed.changedNodeIds.length, MAX_AGENT_CHANGED_IDS);
  assert.equal(trimmed.changedNodeIds[0], 'state-1', 'inserted root IDs stay first');
  assert.equal(trimmed.changedNodeCount, 80);
  assert.equal(trimmed.changedNodeIdsTruncated, true);
  // divlet_frame_manage create returns rootId directly and forwards optional rootClassName.
  let createdArgs = null;
  const created = await runOnRuntime('divlet_frame_manage', { action: 'create', name: 'Hero', width: 1280, height: 800, rootClassName: 'min-h-screen bg-white' }, {
    createArtboard: async args => { createdArgs = args; return { documentId: 'hero', version: 1 }; },
    getEntry: id => ({ document: { id, rootId: 'root' } }),
    info: () => ({ documents: [{ id: 'hero', name: 'Hero', version: 1 }] }),
  });
  assert.equal(created.rootId, 'root');
  assert.equal(createdArgs.rootClassName, 'min-h-screen bg-white');
  assert.deepEqual(forAgent({ documents: [{ id: 'a' }], documentId: 'a' }), { frames: [{ id: 'a' }], frameId: 'a' });
  assert.deepEqual(forAgent({ nodes: { a: { documentId: 'keep' } } }).nodes, { a: { documentId: 'keep' } }, 'user data is never renamed');
  const many = compactComponents({ components: [{ id: 'c', instances: Array.from({ length: 8 }, (_, n) => `f/n${n}`) }] });
  assert.equal(many.components[0].instances.length, 5);
  assert.equal(many.components[0].instanceCount, 8);
  const outline = outlineOf({ id: 'f', name: 'F', version: 1, artboard: {}, rootId: 'r', nodes: { r: { id: 'r', type: 'element', tag: 'main', children: ['t'] }, t: { id: 't', type: 'text', content: 'hello' } } }, LARGE_FRAME_BYTES + 1);
  assert.equal(outline.large, true);
  assert.equal(outline.outline.children[0].text, 'hello');
  assert.equal(openView({ kind: 'project', info: state }).documents.length, 1);
  assert.equal(openView({ kind: 'collection', launcher: 'http://x/', collection: '/c', projects: [{ name: 'A', file: '/c/a.divlet', frames: 2 }] }).projects[0].file, '/c/a.divlet');
});

test('a board only runs the runtime tools it publishes', async () => {
  const calls = [];
  const runtime = { patch: async args => { calls.push(args); return { version: 4 }; } };
  assert.deepEqual(await runOnRuntime('divlet_patch', { frameId: 'one', expectedVersion: 3, patch: { name: 'x' } }, runtime), { version: 4 });
  assert.equal(calls[0].documentId, 'one');
  assert.equal(calls[0].actor, 'agent');
  for (const name of ['divlet_open', 'create_frame', 'nope']) {
    await assert.rejects(() => runOnRuntime(name, {}, runtime), { code: 'UNKNOWN_TOOL' });
  }
});

test('the registry names one live owner per project and forgets dead ones', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'divlet-boards-'));
  const previous = process.env.PI_DIVLET_STATE_DIR;
  process.env.PI_DIVLET_STATE_DIR = path.join(root, 'state');
  t.after(async () => { if (previous === undefined) delete process.env.PI_DIVLET_STATE_DIR; else process.env.PI_DIVLET_STATE_DIR = previous; await rm(root, { recursive: true, force: true }); });

  const project = path.join(root, 'a.divlet');
  await writeFile(project, '{}');
  assert.equal(await findBoard(project), null, 'nothing registered yet');

  const entry = await registerBoard({ file: project, url: 'http://127.0.0.1:1/token/', projectId: 'p1' });
  assert.equal(entry.pid, process.pid);
  const found = await findBoard(project);
  assert.equal(found.url, 'http://127.0.0.1:1/token/');
  assert.equal((await listBoards()).length, 1);

  // A board is only withdrawn by its own url: a later owner's entry survives.
  assert.equal(await unregisterBoard({ file: project, url: 'http://127.0.0.1:2/other/' }), false);
  assert.ok(await findBoard(project));
  assert.equal(await unregisterBoard({ file: project, url: entry.url }), true);
  assert.equal(await findBoard(project), null);

  // An entry whose process is gone is stale and is removed on read.
  const file = path.join(root, 'b.divlet');
  await writeFile(file, '{}');
  await registerBoard({ file, url: 'http://127.0.0.1:3/token/', projectId: 'p2' });
  let stateFile;
  for (const name of await readdir(process.env.PI_DIVLET_STATE_DIR)) {
    if (!name.endsWith('.json')) continue;
    const candidate = path.join(process.env.PI_DIVLET_STATE_DIR, name);
    if (JSON.parse(await readFile(candidate, 'utf8')).projectId === 'p2') stateFile = candidate;
  }
  await writeFile(stateFile, JSON.stringify({ ...JSON.parse(await readFile(stateFile, 'utf8')), pid: 999999 }));
  assert.equal(await findBoard(file), null, 'a dead owner is not attachable');
});

test('preview observations report truncation, full-frame issues, filtering and settle wait', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-obs-'));
  const runtime = await openRuntime({ file: path.join(dir, 'project.divlet'), watch: false, createDemo: true });
  t.after(async () => { await runtime.close(); await rm(dir, { recursive: true, force: true }); });
  const id = runtime.info().documents[0].id;
  const frame = runtime.read({ view: 'frame', documentId: id });
  const render = runtime.getEntry(id).render;
  // Simulate a dense page whose issue sits past the 300-node cap while a live client arrives asynchronously.
  runtime.clients = 1;
  setTimeout(() => {
    runtime.setObservations({
      documentId: id,
      version: render,
      totalNodes: 420,
      truncated: true,
      contentHeight: 980,
      scrollHeight: 980,
      nodes: [
        { id: frame.rootId, rect: { x: 0, y: 0, width: 860, height: 980 }, overflowX: false, overflowY: false },
        { id: 'hero', rect: { x: 20, y: 80, width: 500, height: 400 }, overflowX: false, overflowY: false },
      ],
      issues: [
        { id: 'footer', rect: { x: 20, y: 920, width: 900, height: 30 }, overflowX: true, overflowY: false, exceedsViewport: true },
      ],
      totalIssues: 1,
    });
  }, 40);

  const settled = await runOnRuntime('divlet_read', { view: 'preview', frameId: id, wait: true, issuesOnly: true }, runtime);
  assert.equal(settled.observation.version, frame.version);
  assert.equal(settled.observation.totalNodes, 420);
  assert.equal(settled.observation.truncated, true);
  assert.equal(settled.observation.nodes, undefined, 'issuesOnly omits the full nodes array');
  assert.equal(settled.observation.issues.length, 1);
  assert.equal(settled.observation.issues[0].id, 'footer');
  assert.equal(settled.observation.issues[0].exceedsViewport, true);

  const byId = await runOnRuntime('divlet_read', { view: 'preview', frameId: id, ids: ['hero'] }, runtime);
  assert.deepEqual(byId.observation.nodes.map(n => n.id), ['hero']);
  const byDepth = await runOnRuntime('divlet_read', { view: 'preview', frameId: id, depth: 0 }, runtime);
  assert.deepEqual(byDepth.observation.nodes.map(n => n.id), [frame.rootId]);
  assert.equal(shapePreview({ observation: null }, { issuesOnly: true }).observation, null);
});

test('replace op, data-node-id naming and fitHeight work through the shared tool contract', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-ergo-'));
  const runtime = await openRuntime({ file: path.join(dir, 'project.divlet'), watch: false, createDemo: false });
  t.after(async () => { await runtime.close(); await rm(dir, { recursive: true, force: true }); });

  const created = await runOnRuntime('divlet_frame_manage', { action: 'create', name: 'Matrix', width: 1200, height: 700, rootClassName: 'min-h-screen bg-white' }, runtime);
  const frameId = created.documentId;
  assert.equal(created.rootId, 'root');
  assert.equal(runtime.read({ view: 'frame', documentId: frameId }).nodes.root.className, 'min-h-screen bg-white');

  // Insert with explicit non-DOM data-node-id + separate DOM anchor id.
  const inserted = await runOnRuntime('divlet_edit', {
    frameId, expectedVersion: 1, label: 'Insert card',
    op: { type: 'insert', parentId: 'root', html: '<section data-node-id="pricing-card" id="pricing" data-old="stale" class="p-4"><h2>Old</h2></section>' },
  }, runtime);
  assert.deepEqual(inserted.ids, ['pricing-card']);
  const afterInsert = runtime.read({ view: 'frame', documentId: frameId });
  assert.equal(afterInsert.nodes['pricing-card'].attrs.id, 'pricing', 'DOM anchor id stays intact when data-node-id names the node');
  assert.equal(afterInsert.nodes['pricing-card'].attrs['data-node-id'], undefined, 'data-node-id is stripped from DOM attrs');

  // Replace pricing-card in place reusing the exact same node ID, with zero leaked attributes.
  const replaced = await runOnRuntime('divlet_edit', {
    frameId, expectedVersion: afterInsert.version, label: 'Replace card',
    op: { type: 'replace', id: 'pricing-card', html: '<article data-node-id="pricing-card" class="p-6"><p>New</p></article>' },
  }, runtime);
  assert.deepEqual(replaced.ids, ['pricing-card']);
  const afterReplace = runtime.read({ view: 'frame', documentId: frameId });
  assert.equal(afterReplace.nodes['pricing-card'].tag, 'article');
  assert.equal(afterReplace.nodes['pricing-card'].attrs['data-old'], undefined, 'replaced node does not inherit old attrs');
  assert.equal(afterReplace.nodes['pricing-card'].attrs.id, undefined, 'replaced node does not inherit old DOM id');
  assert.deepEqual(afterReplace.nodes.root.children, ['pricing-card']);

  // Undo restores the previous subtree cleanly.
  await runOnRuntime('divlet_undo', { frameId }, runtime);
  const afterUndo = runtime.read({ view: 'frame', documentId: frameId });
  assert.equal(afterUndo.nodes['pricing-card'].tag, 'section');
  assert.equal(afterUndo.nodes['pricing-card'].attrs['data-old'], 'stale');

  // fitHeight refuses without a fresh observation, then resizes cleanly once observed.
  await assert.rejects(
    () => runOnRuntime('divlet_frame_manage', { action: 'fitHeight', frameId, expectedVersion: afterUndo.version }, runtime),
    { code: 'STALE_PREVIEW' },
  );
  runtime.setObservations({
    documentId: frameId,
    version: runtime.getEntry(frameId).render,
    contentHeight: 1042,
    scrollHeight: 1042,
    nodes: [{ id: 'root', rect: { x: 0, y: 0, width: 1200, height: 1042 }, overflowX: false, overflowY: false }],
  });
  const fitted = await runOnRuntime('divlet_frame_manage', { action: 'fitHeight', frameId, expectedVersion: afterUndo.version }, runtime);
  assert.equal(runtime.read({ view: 'frame', documentId: frameId }).artboard.height, 1042);
  assert.equal(fitted.version, afterUndo.version + 1);
});

test('visual screenshot capture renders a live frame as an image content block and refuses on browser host', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-shot-test-'));
  const runtime = await openRuntime({ file: path.join(dir, 'project.divlet'), watch: false, createDemo: true });
  t.after(async () => { await runtime.close(); await rm(dir, { recursive: true, force: true }); });

  assert.equal(runtime.info().project.capabilities.screenshot, true);
  const frameId = runtime.info().documents[0].id;
  const shot = await runOnRuntime('divlet_read', { view: 'screenshot', frameId, width: 640, height: 400 }, runtime);
  assert.equal(shot.documentId, frameId);
  assert.equal(shot.version, 1);
  assert.deepEqual(shot.viewport, { width: 640, height: 400 });
  assert.equal(shot.mimeType, 'image/png');
  assert.ok(shot.bytes > 100);
  const blocks = toolContent(shot);
  assert.equal(blocks.content.length, 2);
  assert.equal(blocks.content[0].type, 'text');
  assert.equal(blocks.content[1].type, 'image');
  assert.equal(blocks.content[1].mimeType, 'image/png');
  assert.equal(Buffer.from(blocks.content[1].data, 'base64').subarray(0, 4).toString('hex'), '89504e47');
  assert.equal(JSON.parse(blocks.content[0].text).image, undefined, 'base64 bytes stay out of the JSON text block');
  assert.equal(JSON.parse(blocks.content[0].text).frameId, frameId);

  const browserRuntime = await BrowserRuntime.open({ file: 'demo.divlet', source: JSON.stringify({ schemaVersion: 1, name: 'Demo', version: 1, frames: [] }) });
  assert.equal(browserRuntime.info().project.capabilities.screenshot, false);
  await assert.rejects(() => runOnRuntime('divlet_read', { view: 'screenshot' }, browserRuntime), { code: 'CAPTURE_UNAVAILABLE' });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { definePlugin, PLUGIN_API_VERSION } from '@divlet/core/plugin';
import { validateDocument, validateSettings, writeProject } from '@divlet/core/plugin/model';
import { registerPlugin, resolveOpenFile, openRuntime, setStyleEngines } from '@divlet/core/native';
import { exportAs, exporterList, importerFor, importerList } from '@divlet/core/plugins';
import { clientPlugins, compileClasses } from '@divlet/core/engine';

const declaration = (id, capabilities) => definePlugin({ id, apiVersion: PLUGIN_API_VERSION, capabilities });
const exporter = id => ({ id, label: id, extension: '.text', mime: 'text/plain', export: ({ project }) => ({ name: 'project', bytes: project.name }) });
const importer = (id, extension) => ({
  id, label: id, extensions: [extension],
  async claims() { return false; },
  convert(bytes) {
    const name = new TextDecoder().decode(bytes);
    const frame = validateDocument({ schemaVersion: 1, id: 'preview', name, version: 1, artboard: { x: 0, y: 0, width: 120, height: 80 }, rootId: 'root', nodes: { root: { id: 'root', type: 'element', tag: 'main', className: 'accent', children: [] } } });
    return { text: writeProject(validateSettings({ name }), [frame]), stats: { frames: 1 } };
  },
});

test('one plugin can compose import, export, style and editor; the usual writer validates, renders and edits its result', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-plugin-'));
  let runtime;
  t.after(async () => { await runtime?.close(); await rm(dir, { recursive: true, force: true }); });
  const source = path.join(dir, 'design.sample');
  await writeFile(source, 'From an external library');
  await writeFile(path.join(dir, 'panel.js'), 'export const marker = true;');
  const engine = { id: 'probe-style', version: 'v1', async compileClasses(_tokens, classes) { assert.equal(this, engine); return classes.includes('accent') ? '.accent{color:salmon}' : ''; } };
  const plugin = declaration('probe', {
    importers: [importer('probe-format', '.sample')], exporters: [exporter('probe-export')], styleEngines: [engine],
    editorModules: [
      { id: 'probe-panel', entry: 'panel.js', root: dir + path.sep, styleEngine: engine.id },
      { id: 'standalone-panel', entry: 'panel.js', root: dir + path.sep },
    ],
  });
  assert.deepEqual(importerList(), [], 'definePlugin does not install capabilities');
  registerPlugin(plugin);
  registerPlugin(plugin);
  assert.equal(importerList().length, 1);
  assert.equal((await importerFor('example.SAMPLE', () => assert.fail('known extension does not read'))).id, 'probe-format');
  assert.equal(await compileClasses({}, ['accent'], dir, { id: engine.id, version: engine.version }), '.accent{color:salmon}');
  const resolved = await resolveOpenFile(source);
  assert.equal(resolved.file, path.join(dir, 'design.divlet'));
  assert.equal(resolved.created, true);
  assert.equal(await readFile(source, 'utf8'), 'From an external library');
  runtime = await openRuntime({ file: resolved.file, watch: false });
  const info = runtime.info();
  const [frame] = info.documents;
  assert.equal(info.project.name, 'From an external library');
  assert.match(await (await fetch(frame.viewUrl)).text(), /color:salmon/);
  assert.equal((await exportAs('probe-export', { project: validateSettings({ name: info.project.name }), frames: [] })).bytes.toString(), 'From an external library');
  for (const id of ['probe-panel', 'standalone-panel']) {
    const res = await fetch(new URL(`plugins/${id}/panel.js`, runtime.url));
    assert.equal(res.status, 200);
    assert.match(await res.text(), /marker/);
  }
  await runtime.patch({ documentId: frame.id, expectedVersion: frame.version, patch: { name: 'Edited' } });
  assert.equal(JSON.parse(await readFile(resolved.file, 'utf8')).frames[0].name, 'Edited');
  setStyleEngines([]);
  assert.deepEqual(clientPlugins().map(item => item.id), ['standalone-panel']);
  assert.equal((await fetch(new URL('plugins/probe-panel/panel.js', runtime.url))).status, 404);
});

test('registration refusal is structured and leaves no contribution installed', () => {
  const make = extra => declaration('not-installed', { exporters: [exporter('unused-export')], ...extra });
  const before = exporterList();
  assert.throws(() => registerPlugin({ ...make({}), apiVersion: 2 }), { code: 'PLUGIN_API_INCOMPATIBLE', details: { pluginId: 'not-installed', declared: 2, supported: 1 } });
  assert.throws(() => registerPlugin(make({ typo: [] })), { code: 'INVALID_PLUGIN' });
  assert.throws(() => registerPlugin(make({ editorModules: [{ id: 'broken', entry: '../panel.js', root: '/tmp/' }] })), { code: 'INVALID_PLUGIN' });
  for (const extension of ['.sample', '.divlet', '.htm', '.html']) {
    assert.throws(() => registerPlugin(make({ importers: [importer('broken', extension)] })), { code: 'PLUGIN_CONFLICT', details: { pluginId: 'not-installed', capability: 'importers', providerId: 'broken', extension } });
  }
  assert.throws(() => registerPlugin(make({ styleEngines: [{ id: 'broken', compileClasses: true }] })), { code: 'INVALID_PLUGIN' });
  assert.throws(() => registerPlugin(declaration('probe', { exporters: [exporter('different')] })), { code: 'PLUGIN_CONFLICT' });
  assert.deepEqual(exporterList(), before);
  assert.equal(importerList().some(item => item.id === 'broken'), false);
});

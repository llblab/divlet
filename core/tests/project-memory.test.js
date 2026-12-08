import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openRuntime } from '@divlet/core/runtime';
import { forAgent, runOnRuntime } from '@divlet/core/contract';

const specimen = new URL('../../examples/handoff/workshops.divlet', import.meta.url);

test('native handoff retains meaning across tool reads, overrides, structural edits, history and an independent copy', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'divlet-project-memory-'));
  const file = path.join(directory, 'original', 'workshops.divlet');
  const target = path.join(directory, 'handoff');
  const runtimes = [];
  t.after(async () => { for (const runtime of runtimes.reverse()) await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  await mkdir(path.dirname(file));
  await copyFile(specimen, file);
  const open = async location => {
    const runtime = await openRuntime({ file: location, watch: false });
    runtimes.push(runtime);
    return runtime;
  };
  const runtime = await open(file);
  const call = async (name, args, writer = runtime) => forAgent(await runOnRuntime(name, args, writer));
  const frame = (frameId, writer) => call('divlet_read', { view: 'frame', frameId }, writer);
  const patch = async (frameId, patch) => call('divlet_patch', { frameId, expectedVersion: (await frame(frameId)).version, patch });
  const edit = async op => call('divlet_edit', { frameId: 'workshop', expectedVersion: (await frame('workshop')).version, op });
  const project = await call('divlet_read', { view: 'project' });
  const original = await frame('workshop');
  const library = await frame('library');
  const notes = original.nodes['seat-action'].metadata;
  const nodes = await call('divlet_read', { view: 'nodes', frameId: 'library', ids: ['hold-action'], depth: 0 });
  assert.deepEqual(nodes.nodes.nodes[0].metadata, library.nodes['hold-action'].metadata);
  assert.deepEqual(project.frames.find(item => item.id === 'workshop').metadata, original.metadata);
  assert.match(project.project.metadata.constraints[0], /nonbinding/);

  await patch('workshop', { nodes: { 'seat-action': { descendants: {
    'hold-action': { metadata: { states: ['Available on Saturday'] } },
    'hold-label': { content: 'Hold a seat' },
  } } } });
  const changed = await frame('workshop');
  assert.deepEqual(changed.nodes['seat-action'].metadata, notes);
  assert.deepEqual(changed.nodes['seat-action'].descendants['hold-action'].metadata, { states: ['Available on Saturday'] });
  assert.deepEqual(await frame('library'), library);
  assert.match(runtime.render('workshop').html, /Hold a seat/);
  await call('divlet_undo', { frameId: 'workshop' });
  assert.deepEqual((await frame('workshop')).nodes['seat-action'], original.nodes['seat-action']);
  await call('divlet_undo', { frameId: 'workshop', redo: true });
  assert.deepEqual((await frame('workshop')).nodes['seat-action'], changed.nodes['seat-action']);
  await edit({ type: 'duplicate', id: 'seat-action' });
  const afterDuplicate = await frame('workshop');
  assert.equal(Object.values(afterDuplicate.nodes).filter(node => node.type === 'ref').length, 2);
  for (const node of Object.values(afterDuplicate.nodes).filter(node => node.type === 'ref')) {
    assert.deepEqual(node.metadata, notes);
    assert.deepEqual(node.descendants, changed.nodes['seat-action'].descendants);
  }
  await edit({ type: 'detach', id: 'seat-action' });
  const detached = (await frame('workshop')).nodes['seat-action'];
  assert.equal(detached.type, 'element');
  assert.deepEqual(detached.metadata, { ...library.nodes['hold-action'].metadata, states: ['Available on Saturday'], ...notes });
  await call('divlet_undo', { frameId: 'workshop' });
  assert.deepEqual((await frame('workshop')).nodes['seat-action'], changed.nodes['seat-action']);

  let receiver;
  runtime.host = { open: async () => ({ url: (receiver = await open(path.join(target, 'workshops.divlet'))).info().url }) };
  await runtime.saveAs({ path: target, expectedVersion: project.project.version });
  assert.deepEqual((await call('divlet_read', { view: 'project' }, receiver)).project.metadata, project.project.metadata);
  assert.deepEqual(await frame('workshop', receiver), await frame('workshop'));
  assert.deepEqual(await frame('library', receiver), library);
  assert.equal((await call('divlet_read', { view: 'history' }, receiver)).changes.length, 0);
  const exported = await receiver.exportDocument('workshop');
  assert.doesNotMatch(exported.html, /How long should a seat hold last|nonbinding|not the whole workshop series/);
});

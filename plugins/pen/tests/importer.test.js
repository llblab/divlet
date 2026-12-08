import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launch, openRuntime } from '@divlet/core';
import pen from '../index.js';
import { convertPen, summarizePen } from '../lib/convert.js';
import { sourceByteCases, sourceByteViews, checkPublicSourceBytes } from './fixtures/source-bytes.js';

const context = { name: 'byte project', provenance: { source: 'bytes.pen', format: 'pen' } };
const capture = run => {
  try { return { ok: true, value: run() }; }
  catch (error) { return { ok: false, name: error.name, message: error.message, code: error.code ?? null }; }
};

for (const row of sourceByteCases) {
  // Independent compatibility oracle: Buffer's former UTF-8 decode followed by the unchanged JSON/converter APIs.
  const decoded = () => JSON.parse(Buffer.from(row.bytes).toString('utf8'));
  const expectedConvert = capture(() => convertPen(decoded(), context));
  const expectedSummary = capture(() => summarizePen(decoded()));
  for (const view of sourceByteViews) test(`${row.name} via ${view.name} preserves descriptor byte semantics`, async () => {
    const bytes = view.make(row.bytes), backing = new Uint8Array(bytes.buffer);
    const before = [...backing];
    let reads = 0;
    const claimed = await pen.claims('sample.divlet', async file => { assert.equal(file, 'sample.divlet'); reads++; return bytes; });
    assert.equal(reads, 1);
    assert.equal(claimed, row.claims);
    assert.deepEqual(capture(() => pen.convert(bytes, context)), expectedConvert);
    assert.deepEqual(capture(() => pen.summarize(bytes)), expectedSummary);
    assert.deepEqual([...backing], before, 'visible bytes and prefix/suffix storage remain untouched');
  });
}

test('descriptor routing keeps extension shortcuts, native-marker refusal and unreadable-source fallback', async () => {
  let reads = 0;
  const unreadable = async () => { reads++; throw new Error('unreadable'); };
  assert.equal(await pen.claims('source.PEN', unreadable), true);
  assert.equal(await pen.claims('source.html', unreadable), false);
  assert.equal(reads, 0, 'extension routes never read the source');
  assert.equal(await pen.claims('source.divlet', unreadable), false);
  assert.equal(reads, 1);
  const native = new TextEncoder().encode('{"schemaVersion":1,"version":"2.21","children":[]}');
  assert.equal(await pen.claims('source.divlet', async () => native), false);
});

test('the public registry passes plain byte views through legacy-source claims and descriptor calls', async () => {
  const { importerFor } = await import('@divlet/core/plugins');
  assert.deepEqual(await checkPublicSourceBytes(importerFor), { cases: sourceByteCases.length, views: sourceByteViews.length, checks: sourceByteCases.length * sourceByteViews.length });
  assert.equal(await importerFor('/probe.pen', async () => { throw new Error('unexpected read'); }), pen);
});

test('opening a refused conversion retains the source and shows the importer diagnostic', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-peen-refused-'));
  let runtime;
  t.after(async () => { await runtime?.close(); await rm(dir, { recursive: true, force: true }); });
  const file = path.join(dir, 'themed.pen');
  const bytes = JSON.stringify({ version: '2.26', children: [{ id: 'page', type: 'page', theme: { size: 'large' }, children: [] }] });
  await writeFile(file, bytes);
  const opened = await launch(file, { openBoard: options => openRuntime({ ...options, watch: false }) });
  runtime = opened.runtime;
  assert.equal(opened.imported, undefined);
  assert.equal(runtime.info().project.file, file);
  assert.equal(runtime.info().project.capabilities.frames, false);
  assert.deepEqual(runtime.info().diagnostics.map(({ code, message, importContext }) => [code, message, importContext]), [
    ['UNSUPPORTED_PEN_RENDER', 'A themed PEN page cannot be flattened without changing its children.', { nodeId: 'page', property: 'theme' }],
  ]);
  assert.equal(await readFile(file, 'utf8'), bytes);
  await assert.rejects(readFile(path.join(dir, 'themed.divlet')), { code: 'ENOENT' });
});

test('the byte entrypoint keeps dollar text literal and treats format markers as opaque source data', () => {
  for (const variables of [{}, { 100: { type: 'string', value: 'Not the price' } }]) {
    for (const html of [false, true]) {
      const divlet = { metadata: { __note: '$100' }, ...(html && { html: { tag: 'strong', className: '' }, viewport: { width: 120, height: 24 } }) };
      const source = { version: '2.21', format: 'pen', variables, children: [{ id: 'price', type: 'text', width: 120, height: 24, content: '$100', divlet }] };
      const bytes = new TextEncoder().encode(JSON.stringify(source));
      const native = JSON.parse(pen.convert(bytes, context).text), [frame] = native.frames;
      assert.equal(pen.summarize(bytes).frames, 1);
      assert.ok(Object.values(frame.nodes).some(node => node.type === 'text' && node.content === '$100'));
      assert.equal(frame.nodes[frame.rootId].metadata.__note, '$100');
      if (html) assert.equal(frame.nodes[frame.rootId].tag, 'strong');
    }
  }
});

test('missing visual bindings are refused before Peen’s effective values can turn into CSS defaults', () => {
  for (const [type, property] of [['frame', 'clip'], ['rectangle', 'rotation'], ['rectangle', 'enabled'], ['text', 'width']]) {
    const source = { version: '2.21', children: [{ id: 'screen', type: 'frame', width: 120, height: 80, children: [
      { id: 'bound-layer', type, width: 24, height: 24, [property]: '$private-missing' },
    ] }] };
    const bytes = new TextEncoder().encode(JSON.stringify(source));
    assert.throws(() => pen.convert(bytes, context), error => {
      assert.equal(error.code, 'INVALID_VARIABLE');
      assert.deepEqual(error.details, { nodeId: 'bound-layer', causeCode: 'unresolved-variable' });
      assert.doesNotMatch(error.message, /private-missing/);
      return true;
    });
  }
});

test('non-reusable definitions and invalid IDs cannot publish native output or consume a legacy source', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'divlet-peen-ref-scope-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { resolveOpenFile } = await import('@divlet/core');
  const invalidRef = { version: '2.21', children: [
    { id: 'base', type: 'rectangle', width: 20, height: 20 }, { id: 'copy', type: 'ref', ref: 'base' },
  ] };
  for (const [file, input, code] of [
    ['plain.pen', invalidRef, 'INVALID_REF'], ['legacy.divlet', invalidRef, 'INVALID_REF'],
    ['slash.pen', { version: '2.21', children: [{ id: 'a/b', type: 'rectangle' }] }, 'INVALID_PEN'],
  ]) {
    const source = path.join(dir, file), bytes = JSON.stringify(input);
    await writeFile(source, bytes);
    const result = await resolveOpenFile(source);
    assert.equal(result.file, source); assert.equal(result.created, false);
    assert.equal(result.diagnostic.code, code);
    if (code === 'INVALID_REF') assert.deepEqual(result.diagnostic.importContext, { nodeId: 'copy', property: 'ref' });
    assert.equal(await readFile(source, 'utf8'), bytes);
    const unwritten = file.endsWith('.divlet') ? 'legacy.pen' : `${path.basename(file, '.pen')}.divlet`;
    await assert.rejects(readFile(path.join(dir, unwritten)), { code: 'ENOENT' });
  }
});

test('repeated descriptor calls do not carry BOM or truncated decoder state into another source', () => {
  const valid = sourceByteCases[0].bytes, bom = sourceByteCases.find(row => row.name === 'leading UTF-8 BOM').bytes;
  const truncated = sourceByteCases.find(row => row.name === 'truncated UTF-8/JSON').bytes;
  const expected = pen.summarize(Buffer.from(valid));
  for (let index = 0; index < 3; index++) {
    assert.throws(() => pen.summarize(bom), SyntaxError);
    assert.deepEqual(pen.summarize(valid), expected);
    assert.throws(() => pen.summarize(truncated), SyntaxError);
    assert.deepEqual(pen.summarize(valid), expected);
  }
});

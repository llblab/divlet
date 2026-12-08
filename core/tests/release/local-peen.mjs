// Local release checks may stage the unpublished upstream archive. Frozen/registry checks never do.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function localPeenArchive(root, { production = false } = {}) {
  const supplied = process.env.DIVLET_PEEN_ARCHIVE;
  if (!supplied) return [];
  assert.equal(production, false, 'frozen and registry validation must resolve Peen from npm');
  const file = path.resolve(supplied);
  const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const integrity = `sha512-${createHash('sha512').update(await readFile(file)).digest('base64')}`;
  assert.equal(integrity, lock.packages['node_modules/@divlet/peen'].integrity, 'local Peen archive must match the pinned release bytes');
  return [file];
}

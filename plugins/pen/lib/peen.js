// Peen owns the normalized PEN document; this adapter chooses which canvas layers become Divlet artboards.
import { createDocument, findLayoutNode, layoutFor, parseDocument, PenError, variableValue } from '@divlet/peen/core';
import { DivletError, SOURCE_LIMITS } from '../../../core/plugin-model.ts';

/** Scope-free variable lookup for the importer's current unthemed profile. Do not resolve opaque extension fields. */
export function penVariableValues(variables) {
  const context = { ...createDocument(), variables };
  return name => variableValue(context, name);
}

/** Use Peen's layer bounds, not page bounds (which include its canvas offset). */
export function measurePenLayer(document, id) {
  let approximate = false;
  try {
    const { pages, warnings } = layoutFor(document, id, { onDiagnostic: () => { approximate = true; } });
    if (!approximate && !warnings.size && pages[0]) return findLayoutNode(pages[0].root, id)?.bounds;
  } catch (error) {
    if (error instanceof PenError && error.code === 'layout-limit') throw new DivletError('TOO_LARGE', error.message, { causeCode: error.code, nodeId: error.nodeId });
    throw error;
  }
  return undefined;
}

export function penFailure(error) {
  if (!(error instanceof PenError)) return error;
  const code = error.code === 'layout-limit' || error.code === 'document-limit' || error.code === 'mesh-limit' ? 'TOO_LARGE'
    : error.code.startsWith('unsupported-') ? 'UNSUPPORTED_PEN_RENDER' : 'INVALID_PEN';
  return new DivletError(code, error.message, { causeCode: error.code, nodeId: error.nodeId });
}

export function readCanvas(input) {
  if (typeof input?.version !== 'string' || !input.version) throw new DivletError('INVALID_PROJECT', 'A PEN source needs an explicit format version.');
  let document;
  try { document = parseDocument(input); }
  catch (error) { throw penFailure(error); }
  // Peen may generate IDs for drafts. Import needs stable IDs for component and override addresses.
  const pending = [...input.children];
  while (pending.length) {
    const node = pending.pop();
    if (!node.id) throw new DivletError('INVALID_PEN', 'PEN import requires an explicit ID for every page and layer.');
    for (const child of node.children ?? []) pending.push(child);
  }
  // The PEN profile currently imported by Divlet does not resolve imported component libraries or variant themes.
  for (const field of ['imports', 'themes']) {
    if (document[field] !== undefined && (!document[field] || typeof document[field] !== 'object' || Object.keys(document[field]).length)) {
      throw new DivletError('UNSUPPORTED_PEN_RENDER', `PEN ${field} are not supported by this importer.`, { property: field });
    }
  }
  const diagnostics = [];
  const children = [];
  for (const page of document.children) {
    const omitted = Object.keys(page).filter(key => !['id', 'type', 'name', 'children'].includes(key));
    // Dropping a page theme could change the appearance of all its children.
    if (omitted.includes('theme')) throw new DivletError('UNSUPPORTED_PEN_RENDER', 'A themed PEN page cannot be flattened without changing its children.', { nodeId: page.id, property: 'theme' });
    if (omitted.length) diagnostics.push({ code: 'PEN_PAGE_PROPERTIES', message: 'Page-level properties are not transferred to individual Divlet artboards.', count: omitted.length, nodes: [page.id] });
    if (children.length + page.children.length > SOURCE_LIMITS.roots) throw new DivletError('TOO_LARGE', `A project can hold at most ${SOURCE_LIMITS.roots} artboards.`);
    children.push(...page.children);
  }
  const { version, variables, divlet } = document;
  return { canvas: { version, variables, divlet, children }, document, diagnostics };
}

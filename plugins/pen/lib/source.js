// Divlet's source adapter: choose artboards, validate native presentation, and address Peen occurrences in the target projection.
import { resolveOccurrences } from '@divlet/peen/core';
import { DivletError, LIMITS, PROJECTION_LIMITS, validateSettings, json } from '../../../core/plugin-model.ts';
import { readCanvas, penFailure, penVariableValues } from './peen.js';
import { validateDivletPresentation, validateWebProperties } from './validate.js';

const units = new Set(['', 'px', 'rem', 'em', '%', 'ms', 's', 'deg']);
const fail = (code, message, details) => { throw new DivletError(code, message, details); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value, key) => value != null && Object.hasOwn(value, key);
const admitted = new WeakSet();
const literalFields = ['divlet', 'content', 'name', 'geometry', 'url', 'scriptUri', 'icon', 'library'];

function projectSettings(source) {
  const extension = source.divlet;
  if (extension !== undefined && !record(extension)) fail('INVALID_DIVLET', 'The project Divlet extension must be an object.');
  const aliases = extension?.theme ?? {};
  const valueOf = penVariableValues(source.variables);
  if (!record(aliases)) fail('INVALID_DIVLET_THEME', 'divlet.theme must map CSS custom properties to PEN variable references.');
  let bytes = 0;
  const tokens = Object.fromEntries(Object.entries(aliases).map(([name, alias]) => {
    const variable = typeof alias === 'string' && alias.startsWith('$') ? alias.slice(1) : alias?.variable;
    const unit = record(alias) ? alias.unit ?? '' : '';
    if (typeof variable !== 'string' || !hasOwn(source.variables, variable) || !units.has(unit)) fail('INVALID_DIVLET_THEME', `${name} must refer to a declared PEN variable and a supported CSS unit.`);
    const value = valueOf(variable);
    if (!['number', 'string'].includes(typeof value) || (unit && typeof value !== 'number')) fail('UNSUPPORTED_DIVLET_THEME', `${name} needs a compatible string or numeric value.`);
    bytes += Buffer.byteLength(name) + Buffer.byteLength(String(value)) + unit.length + 2;
    if (bytes > LIMITS.bytes) fail('TOO_LARGE', 'Divlet theme aliases exceed the CSS budget.');
    return [name, `${value}${unit}`];
  }));
  return validateSettings({ name: extension?.name, css: extension?.css, metadata: extension?.metadata, outputDir: extension?.outputDir, tokens });
}

export function readProject(input) {
  if (admitted.has(input)) return input;
  // The host bounds bytes before parsing. Direct consumers also get the Divlet JSON depth and value policy.
  json(input, 'PEN source', 0, true, 272);
  const { canvas: source, document, diagnostics } = readCanvas(input);
  if (source.version !== '2.21') diagnostics.push({ code: 'UNVERIFIED_PEN_VERSION', message: `Conversion was verified against the PEN 2.21 presentation profile; this source is ${source.version}.`, count: 1, nodes: [] });
  const settings = projectSettings(source);
  const sharedNodes = new Set();
  const visit = (node, shared = false) => {
    const owned = shared || node.reusable === true;
    if (owned) sharedNodes.add(node.id);
    for (const child of node.children ?? []) visit(child, owned);
  };
  for (const node of source.children) visit(node);
  let pages;
  try { pages = resolveOccurrences(document, { opaqueFields: literalFields, onDiagnostic: issue => {
    // Peen omits unresolved values in the effective tree. An omitted visual property is not a safe default.
    if (issue.code === 'unresolved-variable') fail('INVALID_VARIABLE', 'A PEN property refers to a variable that could not be resolved.', { nodeId: issue.nodeId, causeCode: issue.code });
    diagnostics.push({ code: issue.code.toUpperCase().replaceAll('-', '_'), message: issue.message, count: 1, nodes: issue.nodeId ? [issue.nodeId] : [] });
  } }); }
  catch (error) { throw penFailure(error); }
  const roots = new Map(pages.flatMap(page => page.children.map(item => [item.address, item])));
  const rootIds = new Set(roots.keys());
  const checkOccurrence = (occurrence, rawRoot, isRoot = false) => {
    const fields = occurrence.node.divlet;
    if (occurrence.instanceId && occurrence.node.reusable !== true) fail('INVALID_REF', 'A Divlet component instance requires a reusable PEN definition.', { nodeId: occurrence.address, property: 'ref' });
    // The intake profile cannot retain per-occurrence theme-dependent live CSS variables yet.
    if (occurrence.authored.theme !== undefined) fail('UNSUPPORTED_PEN_RENDER', 'A themed PEN layer cannot retain native variable bindings in this importer.', { nodeId: occurrence.address, property: 'theme' });
    if (fields !== undefined) {
      try {
        validateWebProperties(fields);
        validateDivletPresentation(fields, { canvasRoot: isRoot, variables: source.variables ?? {} });
        if (isRoot && fields.html && !hasOwn(rawRoot?.divlet, 'viewport')) fail('INVALID_DIVLET', 'An HTML-owned artboard needs its own viewport.');
        if (fields.html?.link && (occurrence.instanceId || occurrence.address !== occurrence.sourceId || sharedNodes.has(occurrence.sourceId) || !rootIds.has(fields.html.link.frame))) fail('INVALID_DIVLET', 'Native links require an unshared target occurrence and existing artboard.');
      } catch (error) { fail('INVALID_DIVLET', `Invalid Divlet presentation on ${occurrence.address}: ${error.message}`, { nodeId: occurrence.address, property: 'divlet', causeCode: error.code }); }
    }
    for (const child of occurrence.children) checkOccurrence(child, null);
  };
  for (const rawRoot of source.children) {
    const root = roots.get(rawRoot.id);
    if (root) checkOccurrence(root, rawRoot, true);
  }
  const project = { format: 'pen', source, document, roots, settings, sharedNodes, diagnostics };
  admitted.add(project);
  return project;
}

/** Move the provider's occurrence identity into the renderer's native contribution addresses. */
export function materializeProject(input, { rootIds, maxNodes = PROJECTION_LIMITS.nodes, maxBytes = PROJECTION_LIMITS.bytes } = {}) {
  const project = readProject(input);
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1 || maxNodes > PROJECTION_LIMITS.nodes || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > PROJECTION_LIMITS.bytes) fail('INVALID_LIMIT', 'Invalid native projection work budget.');
  const selected = rootIds ?? [...project.roots.keys()];
  if (!Array.isArray(selected) || selected.some(id => !project.roots.has(id)) || new Set(selected).size !== selected.length) fail('INVALID_PROJECT', 'Expected unique canvas-root IDs.');
  const nodes = new Map();
  let bytes = 0, instances = 0;
  const emit = (occurrence, parentPath = []) => {
    if (nodes.size >= maxNodes) fail('TOO_LARGE', 'Native projection exceeds the node budget.');
    const { sourceId, instanceId } = occurrence;
    const instancePath = instanceId ? [...parentPath, instanceId] : parentPath;
    if (instanceId) instances++;
    const provenance = { sourceId, instancePath, ...(instanceId && { instanceId }) };
    const key = JSON.stringify([instancePath, sourceId]);
    if (nodes.has(key)) fail('INVALID_PROJECTION', 'Ambiguous native occurrence identity.');
    const node = { key, type: occurrence.node.type, properties: occurrence.authored, resolved: occurrence.node, layout: occurrence.layout, provenance, children: [] };
    bytes += Buffer.byteLength(JSON.stringify([occurrence.node, provenance]));
    if (bytes > maxBytes) fail('TOO_LARGE', 'Native projection exceeds the byte budget.');
    nodes.set(key, node);
    node.children = occurrence.children.map(child => emit(child, instancePath));
    return node;
  };
  return { format: 'pen-projection', roots: selected.map(id => emit(project.roots.get(id))), nodes, diagnostics: structuredClone(project.diagnostics), sharedNodes: project.sharedNodes, work: { nodes: nodes.size, bytes, instances } };
}

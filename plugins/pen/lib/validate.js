// Admission of Divlet's own presentation fields on foreign layers. Peen decodes and resolves the document.
import { HTML_TAGS, SVG_TAGS, SOURCE_LIMITS, fail, json, metadata, object, safeAttribute, string, validStyle } from '../../../core/plugin-model.ts';

/** Interpreted node-level Divlet v1 fields; the PEN reader preserves their original wire values. */
export function validateWebProperties(input) {
  object(input, 'node.divlet');
  json(input, 'node.divlet', 0, true, SOURCE_LIMITS.depth * 4 + 16);
  const value = structuredClone(input);
  if (Object.hasOwn(value, 'tag') && !HTML_TAGS.has(value.tag) && !SVG_TAGS.has(value.tag)) fail(`Unsupported Divlet HTML/SVG tag: ${value.tag}`);
  if (Object.hasOwn(value, 'className')) value.className = string(value.className, 'node.divlet.className', 32768);
  if (Object.hasOwn(value, 'style')) value.style = validStyle(value.style, 'node.divlet');
  if (Object.hasOwn(value, 'attrs')) {
    object(value.attrs, 'node.divlet.attrs');
    for (const [name, text] of Object.entries(value.attrs)) {
      if (name.toLowerCase() === 'data-pen-style') fail('data-pen-style is owned by the PEN renderer.');
      safeAttribute(name, text, 'node.divlet');
      value.attrs[name] = string(text, `node.divlet.attrs.${name}`);
    }
  }
  if (Object.hasOwn(value, 'metadata')) value.metadata = metadata(value.metadata, 'node.divlet.metadata');
  return value;
}

/** Known presentation fields only; occurrence inheritance and full render/commit admission have separate owners. */
export function validateDivletPresentation(input, { canvasRoot = false, variables = {} } = {}) {
  object(input, 'node.divlet');
  if (typeof canvasRoot !== 'boolean') fail('canvasRoot must be a boolean');
  object(variables, 'PEN variables');
  json(input, 'node.divlet', 0, true, SOURCE_LIMITS.depth * 4 + 16);
  if (Buffer.byteLength(JSON.stringify(input)) > SOURCE_LIMITS.bytes) fail('Divlet presentation input exceeds the source byte budget');
  const value = structuredClone(input);
  if (Object.hasOwn(value, 'html') && value.html !== false) {
    const html = object(value.html, 'node.divlet.html');
    if (!Object.hasOwn(html, 'tag') || !Object.hasOwn(html, 'className')) fail('node.divlet.html requires explicit tag and className');
    if (typeof html.tag !== 'string') fail('node.divlet.html.tag must be an HTML/SVG tag string');
    const known = Object.fromEntries(['tag', 'className', 'attrs', 'style'].filter(key => Object.hasOwn(html, key)).map(key => [key, html[key]]));
    value.html = { ...html, attrs: {}, style: {}, ...validateWebProperties(known) };
    if (Object.hasOwn(html, 'link')) {
      const link = object(html.link, 'node.divlet.html.link');
      if (html.tag !== 'a' || Object.keys(html.attrs || {}).some(key => key.toLowerCase() === 'href') || Object.keys(link).length !== 2 || !Object.hasOwn(link, 'frame') || !Object.hasOwn(link, 'suffix') || typeof link.frame !== 'string' || !link.frame || typeof link.suffix !== 'string' || link.suffix.length > 65536 || !/^(?:\?[^#]*)?(?:#.*)?$/.test(link.suffix) || /[\u0000-\u0020\u007f\\]/.test(link.suffix)) fail('HTML link requires one canonical frame and a query/fragment suffix on an anchor without literal href');
    }
  }
  if (Object.hasOwn(value, 'viewport')) {
    if (!canvasRoot) fail('Divlet viewport belongs to serialized canvas roots only');
    const viewport = object(value.viewport, 'node.divlet.viewport');
    for (const key of ['width', 'height']) {
      if (!Object.hasOwn(viewport, key)) fail('Divlet viewport requires width and height');
      const raw = viewport[key];
      if (key === 'height' && raw === 'content') continue;
      let dimension = raw;
      if (typeof raw === 'string' && raw.startsWith('$')) {
        const variable = Object.hasOwn(variables, raw.slice(1)) ? variables[raw.slice(1)] : null;
        if (!variable || !Object.hasOwn(variable, 'type') || variable.type !== 'number' || !Object.hasOwn(variable, 'value')) fail('Viewport reference must resolve to a numeric PEN variable');
        dimension = variable.value;
      }
      if (!Number.isFinite(dimension) || dimension < 1 || dimension > 16384) fail('Viewport dimensions must resolve to finite numbers between 1 and 16384');
    }
  }
  if (canvasRoot && value.html && !Object.hasOwn(value, 'viewport')) fail('An HTML-owned canvas root requires explicit viewport intent');
  return value;
}

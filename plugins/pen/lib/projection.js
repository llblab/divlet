import { createHash } from 'node:crypto';
import { parseFragment } from 'parse5';
import postcss from 'postcss';
import { iconLicense, meshWorkBudget, pathViewBox, polygonPath, renderGradientPaint, renderMeshPaint, resolveIcon } from '@divlet/peen';
import { validateDocument, DivletError, PROJECTION_LIMITS } from '../../../core/plugin-model.ts';
import { validateWebProperties } from './validate.js';
import { readProject, materializeProject } from './source.js';
import { penFailure, penVariableValues } from './peen.js';

function presentation(run) {
  try { return run(); }
  catch (error) { throw penFailure(error); }
}

function glyphNodes(icon) {
  const elements = parseFragment(`<svg>${icon.body}</svg>`).childNodes[0]?.childNodes ?? [];
  if (!elements.length || elements.some(node => !node.tagName || node.childNodes?.length)) error('Unsupported SVG glyph structure.', undefined, 'UNSUPPORTED_PEN_RENDER');
  return elements;
}

function error(message, details, code = 'INVALID_HTML') {
  throw new DivletError(code, message, details);
}


/** Build an ephemeral DOM document for the existing codecs; never write this projection as PEN source. */
export function sourceFrame(input, rootId, options = {}) {
  const project = readProject(input);
  if (project.format !== 'pen') error('sourceFrame requires a PEN source.', undefined, 'UNSUPPORTED_PEN_RENDER');
  return sourceFrameView(project, rootId, options);
}

/**
 * `options.reference(name, type, unit)` lets the caller keep variables live: for a `$name` property it returns the CSS to
 * use (typically `var(--token)`, declaring the token itself) or null to inline the literal. Without it every variable is
 * resolved to its literal value. `includeProjectCss: false` leaves shared authored CSS with the converter for final ordering.
 */
function sourceFrameView(project, rootId, { reference, includeProjectCss = true, measureViewport } = {}) {
  const settings = project.settings;
  const view = materializeProject(project, { rootIds: [rootId] });
  const root = view.roots[0];
  const diagnostics = structuredClone(view.diagnostics);
  const warn = (code, message, id) => {
    const previous = diagnostics.find(item => item.code === code);
    if (previous) { previous.count++; if (previous.nodes.length < 8) previous.nodes.push(id); }
    else diagnostics.push({ code, message, count: 1, nodes: [id] });
  };
  const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 20);
  const idOf = node => `p-${digest(node.key)}`;
  const valueOf = penVariableValues(project.source.variables);
  const scalar = (value, type) => {
    if (typeof value === 'string' && value.startsWith('$')) {
      const variable = Object.hasOwn(project.source.variables || {}, value.slice(1)) ? project.source.variables[value.slice(1)] : null;
      if (!variable || variable.type !== type || typeof variable.value === 'string' && variable.value.startsWith('$')) error('Unsupported variable interpretation in PEN rendering.', undefined, 'UNSUPPORTED_PEN_RENDER');
      value = valueOf(value.slice(1));
    }
    const primitive = type === 'color' ? 'string' : type;
    if (typeof value !== primitive && !(type === 'string' && typeof value === 'number')) error(`Unsupported PEN ${type} property value.`, undefined, 'UNSUPPORTED_PEN_RENDER');
    return value;
  };
  const number = value => scalar(value, 'number');
  const literalColor = value => String(scalar(value, 'color'));
  // A variable reference stays a reference (validated first) when the caller keeps variables live.
  const live = (value, type, unit) => {
    if (!reference || typeof value !== 'string' || !value.startsWith('$')) return null;
    scalar(value, type);
    return reference(value.slice(1), type, unit) ?? null;
  };
  const px = value => live(value, 'number', 'px') ?? `${number(value)}px`;
  const color = value => live(value, 'color', '') ?? literalColor(value);
  const solidPaint = (value, paint = color) => {
    if (Array.isArray(value)) {
      if (!value.length) return null;
      if (value.length !== 1) error('Unsupported PEN solid paint layers.', undefined, 'UNSUPPORTED_PEN_RENDER');
      return solidPaint(value[0], paint);
    }
    if (value && typeof value === 'object') {
      if (value.enabled === false) return null;
      if (value.type !== 'color' || value.opacity !== undefined) error('Unsupported PEN solid paint.', undefined, 'UNSUPPORTED_PEN_RENDER');
      return paint(value.color);
    }
    return paint(value);
  };
  const box = (value, id) => {
    if (Array.isArray(value)) {
      if (![2, 4].includes(value.length)) error('Unsupported PEN box array.', undefined, 'UNSUPPORTED_PEN_RENDER');
      warn('BOX_ORDER_POLICY', 'Padding/radius arrays use CSS side/corner order; reference rendering remains required.', id);
      return value.map(px).join(' ');
    }
    return px(value);
  };
  const nodes = {};
  const provenance = new Map();
  const styles = new Map();
  const meshBudget = meshWorkBudget();
  let icons = false, renderedNodes = 0;
  const add = (node, origin) => {
    if (++renderedNodes > PROJECTION_LIMITS.nodes) error('Native DOM projection exceeds its node budget.', undefined, 'TOO_LARGE');
    if (Object.hasOwn(nodes, node.id)) error('Duplicate generated PEN DOM ID.', undefined, 'INVALID_PROJECTION');
    nodes[node.id] = node;
    if (origin) provenance.set(node.id, origin);
    return node.id;
  };
  const styleKey = style => {
    const raw = JSON.stringify(style);
    if (!styles.has(raw)) {
      const safe = validateWebProperties({ style }).style;
      const declarations = Object.entries(safe).map(([name, value]) => `${name}:${value}`).join(';');
      styles.set(raw, { key: digest(declarations), declarations });
    }
    return styles.get(raw).key;
  };
  const dimension = (style, key, value, intent, parentFlow, isRoot, id) => {
    if (intent.mode === 'fixed') { style[key] = live(value, 'number', 'px') ?? `${intent.value}px`; return; }
    if ('fallback' in intent && intent.fallback !== undefined) warn('PARAMETERIZED_SIZING', 'Peen measured the fallback; CSS uses the editable flow sizing strategy.', id);
    if (intent.mode === 'fit') { style[key] = 'auto'; return; }
    if (intent.mode !== 'fill') {
      if (value !== undefined) error('Unsupported sizing for a native layout.', { nodeId: id }, 'UNSUPPORTED_PEN_RENDER');
      return;
    }
    const main = key === 'width' && parentFlow === 'row' || key === 'height' && parentFlow === 'column';
    if (main && !isRoot) { style.flex = '1 1 0px'; style[key] = '0px'; }
    else { style[key] = '100%'; style['align-self'] = 'stretch'; }
  };
  const render = (item, parentFlow = null, isRoot = false) => {
    const id = idOf(item);
    const authored = item.properties, layout = item.layout;
    const p = { ...item.resolved };
    // These known Divlet CSS properties can retain the original binding instead of baking it in.
    for (const key of ['x', 'y', 'padding', 'gap', 'cornerRadius', 'fontSize', 'lineHeight', 'fontFamily', 'fontWeight', 'fill', 'effect']) {
      if (Object.hasOwn(authored, key)) p[key] = authored[key];
    }
    if (typeof authored.stroke === 'string' || Array.isArray(authored.stroke)) p.stroke = authored.stroke;
    if (authored.strokeWidth !== undefined) p.strokeWidth = authored.strokeWidth;
    const bundle = p.divlet?.html && typeof p.divlet.html === 'object' ? p.divlet.html : null;
    const origin = { ...item.provenance, key: item.key, nodeType: item.type, presentation: bundle ? 'html' : 'native', htmlScope: view.sharedNodes.has(item.provenance.instancePath[0] ?? item.provenance.sourceId) ? 'shared' : 'local' };
    const web = p.divlet ? validateWebProperties(p.divlet) : {};
    if (bundle) {
      if (!['frame', 'text', 'rectangle'].includes(item.type) || item.type !== 'frame' && item.children.length) error('HTML ownership on this PEN primitive is outside the admitted presentation region.', undefined, 'UNSUPPORTED_PEN_RENDER');
      const html = validateWebProperties(Object.fromEntries(['tag', 'className', 'attrs', 'style'].filter(key => Object.hasOwn(bundle, key)).map(key => [key, bundle[key]])));
      if (bundle.link) {
        html.attrs = { ...html.attrs, href: `pen-${digest(bundle.link.frame)}.html${bundle.link.suffix}` };
        origin.link = structuredClone(bundle.link);
      }
      const children = [];
      if (item.type === 'text' && p.content !== undefined) children.push(add({ id: `${id}-text`, type: 'text', content: p.content, metadata: {} }, { ...origin, part: 'text' }));
      children.push(...item.children.map(child => render(child, 'html')));
      return add({ id, type: 'element', tag: html.tag, className: html.className, attrs: html.attrs || {}, style: html.style || {}, children, metadata: { ...web.metadata, ...(typeof p.name === 'string' ? { name: p.name } : {}), pen: origin } }, origin);
    }
    if (parentFlow === 'html') error('A native child under an HTML-owned parent requires an admitted contextual promotion closure.', undefined, 'UNSUPPORTED_PEN_RENDER');
    const style = { 'min-width': '0px', 'min-height': '0px', 'flex-shrink': '0' };
    let tag = 'div';
    let attrs = {};
    let children = [];
    let flow = null;
    if (item.type === 'frame') {
      if (p.layout !== undefined && !['horizontal', 'vertical', 'none'].includes(p.layout)) error('Unsupported PEN layout for native conversion.', undefined, 'UNSUPPORTED_PEN_RENDER');
      flow = layout.flow === 'horizontal' ? 'row' : layout.flow === 'vertical' ? 'column' : null;
      style.position = 'relative';
      if (flow) { style.display = 'flex'; style['flex-direction'] = flow; }
      if (flow && p.gap !== undefined) style.gap = live(p.gap, 'number', 'px') ?? `${layout.gap}px`;
      if (flow && p.padding !== undefined) {
        const original = Array.isArray(p.padding) ? p.padding : [p.padding];
        if (![1, 2, 4].includes(original.length)) error('Unsupported padding profile.', { nodeId: item.provenance.sourceId }, 'UNSUPPORTED_PEN_RENDER');
        const indices = original.length === 4 ? [0, 1, 2, 3] : original.length === 2 ? [0, 1, 0, 1] : [0, 0, 0, 0];
        const values = ['top', 'right', 'bottom', 'left'].map((side, index) => live(original[indices[index]], 'number', 'px') ?? `${layout.padding[side]}px`);
        style.padding = values.every(value => value === values[0]) ? values[0] : values[0] === values[2] && values[1] === values[3] ? values.slice(0, 2).join(' ') : values.join(' ');
      }
      const align = { center: 'center', end: 'flex-end', start: 'flex-start', space_between: 'space-between', space_around: 'space-around' };
      if (p.alignItems !== undefined) { if (!Object.hasOwn(align, p.alignItems)) error('Unsupported PEN alignItems.', undefined, 'UNSUPPORTED_PEN_RENDER'); style['align-items'] = align[p.alignItems]; }
      if (p.justifyContent !== undefined) { if (!Object.hasOwn(align, p.justifyContent)) error('Unsupported PEN justifyContent.', undefined, 'UNSUPPORTED_PEN_RENDER'); style['justify-content'] = align[p.justifyContent]; }
      if (p.clip) style.overflow = 'hidden';
    } else if (item.type === 'text') {
      style['white-space'] = 'pre-wrap';
      if (p.content !== undefined) add({ id: `${id}-text`, type: 'text', content: p.content, metadata: {} }, { ...origin, part: 'text' });
      if (p.content !== undefined) children.push(`${id}-text`);
    } else if (['icon', 'path', 'polygon'].includes(item.type)) {
      tag = 'svg'; attrs.xmlns = 'http://www.w3.org/2000/svg';
      if (item.type === 'icon') {
        const icon = resolveIcon(p);
        if (!icon) error('Unsupported or unavailable PEN icon.', undefined, 'UNSUPPORTED_PEN_RENDER');
        icons = true;
        Object.assign(attrs, { viewBox: `0 0 ${icon.width} ${icon.height}`, role: 'img', 'aria-label': p.name || p.icon });
        children = glyphNodes(icon).map((shape, index) => add({
          id: `${id}-glyph${index}`, type: 'element', tag: shape.tagName, attrs: Object.fromEntries(shape.attrs.map(attr => [attr.name, attr.value])), children: [], metadata: {},
        }, { ...origin, part: 'glyph', readOnly: true }));
      } else if (item.type === 'polygon') {
        if (p.rotation !== undefined && number(p.rotation) !== 0 || ['flipX', 'flipY'].some(key => p[key] !== undefined && scalar(p[key], 'boolean')) || p.effect && p.effect.enabled !== false && p.effect.type !== 'blur') error('Polygon transforms/effects require a separately admitted geometry policy.', undefined, 'UNSUPPORTED_PEN_RENDER');
        if (p.effect && p.effect.enabled !== undefined && typeof p.effect.enabled !== 'boolean' || p.opacity !== undefined && (number(p.opacity) < 0 || number(p.opacity) > 1)) error('Unsupported polygon visibility/opacity context.', undefined, 'UNSUPPORTED_PEN_RENDER');
        const paints = Array.isArray(p.fill) ? p.fill : [p.fill];
        if (paints.some(fill => Array.isArray(fill) || fill && typeof fill === 'object' && fill.enabled !== false && (fill.blendMode !== undefined && fill.blendMode !== 'normal' || fill.enabled !== undefined && typeof fill.enabled !== 'boolean'))) error('Unsupported polygon paint enable/compositing context.', undefined, 'UNSUPPORTED_PEN_RENDER');
        const width = number(p.width), height = number(p.height);
        const geometry = presentation(() => polygonPath(width, height, p.polygonCount, item.resolved.cornerRadius));
        Object.assign(attrs, { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none' });
        style.color = 'transparent';
        children.push(add({ id: `${id}-path`, type: 'element', tag: 'path', attrs: { d: geometry, fill: 'currentColor' }, children: [], metadata: {} }, { ...origin, part: 'geometry', readOnly: true }));
        warn('POLYGON_GEOMETRY_POLICY', 'Divlet uses top-first clockwise bbox vertices and locally clamped circular fillets; exact Pencil parity is unverified.', item.provenance.sourceId);
      } else {
        attrs.viewBox = presentation(() => pathViewBox(p.geometry, p.viewBox)).join(' ');
        attrs.preserveAspectRatio = 'none';
        if (p.fillRule !== undefined && !['nonzero', 'evenodd'].includes(p.fillRule)) error('Unsupported PEN path fill rule.', undefined, 'UNSUPPORTED_PEN_RENDER');
        children.push(add({ id: `${id}-path`, type: 'element', tag: 'path', attrs: { d: p.geometry, fill: 'currentColor', ...(p.fillRule === undefined ? {} : { 'fill-rule': p.fillRule }) }, children: [], metadata: {} }, { ...origin, part: 'geometry', readOnly: true }));
      }
    } else if (item.type === 'ellipse') {
      if (p.innerRadius !== undefined && number(p.innerRadius) !== 0 || p.sweepAngle !== undefined && Math.abs(number(p.sweepAngle)) !== 360) error('Partial/ring PEN ellipses require separate geometry support.', undefined, 'UNSUPPORTED_PEN_RENDER');
      style['border-radius'] = '50%';
    } else if (item.type !== 'rectangle') error(`Unsupported PEN node type: ${item.type}`, undefined, 'UNSUPPORTED_PEN_RENDER');
    if (p.layoutPosition !== undefined && p.layoutPosition !== 'absolute') error('Unsupported PEN layout position.', undefined, 'UNSUPPORTED_PEN_RENDER');
    if (p.textGrowth !== undefined && p.textGrowth !== 'fixed-width') error('Unsupported PEN text growth.', undefined, 'UNSUPPORTED_PEN_RENDER');
    dimension(style, 'width', authored.width, layout.width, parentFlow, isRoot, item.provenance.sourceId);
    dimension(style, 'height', authored.height, layout.height, parentFlow, isRoot, item.provenance.sourceId);
    if (!isRoot && (parentFlow === 'none' || layout.absolute)) {
      style.position = 'absolute';
      if (p.x !== undefined) style.left = px(p.x);
      if (p.y !== undefined) style.top = px(p.y);
    }
    if (p.cornerRadius !== undefined && !['ellipse', 'polygon'].includes(item.type)) style['border-radius'] = box(p.cornerRadius, item.provenance.sourceId);
    if (p.enabled === false) { style.display = 'none'; warn('DISABLED_LAYOUT_POLICY', 'Disabled nodes are omitted from layout; source values are retained.', item.provenance.sourceId); }
    if (p.opacity !== undefined) {
      const value = number(p.opacity);
      if (value >= 0 && value <= 1) style.opacity = String(value);
      else warn('AMBIGUOUS_OPACITY', 'Opacity outside 0–1 cannot be represented without changing the authored value.', item.provenance.sourceId);
    }
    if (p.fontSize !== undefined) style['font-size'] = px(p.fontSize);
    if (p.fontWeight !== undefined) style['font-weight'] = live(p.fontWeight, 'string', '') ?? String(scalar(p.fontWeight, 'string'));
    if (p.lineHeight !== undefined) style['line-height'] = live(p.lineHeight, 'number', '') ?? String(number(p.lineHeight));
    if (p.fontFamily !== undefined) {
      style['font-family'] = live(p.fontFamily, 'string', 'family') ?? `${JSON.stringify(String(scalar(p.fontFamily, 'string')))},system-ui,sans-serif`;
      warn('FONT_DEPENDENCY', 'Font names are retained with system fallback; no font files are loaded by the source codec.', item.provenance.sourceId);
    }
    if (p.textAlign !== undefined) {
      if (!['left', 'center', 'right', 'start', 'end'].includes(p.textAlign)) error('Unsupported PEN text alignment.', undefined, 'UNSUPPORTED_PEN_RENDER');
      style['text-align'] = p.textAlign;
    }
    if (p.fill !== undefined) {
      if (['text', 'icon', 'path', 'polygon'].includes(item.type)) {
        style.color = solidPaint(p.fill) ?? 'transparent';
      } else {
        const resolvedPaints = Array.isArray(item.resolved.fill) ? item.resolved.fill : [item.resolved.fill];
        const paints = new Map((Array.isArray(p.fill) ? p.fill : [p.fill]).map((fill, index) => [fill, resolvedPaints[index]]));
        const fills = (Array.isArray(p.fill) ? p.fill : [p.fill]).filter(fill => !(fill && typeof fill === 'object' && fill.enabled === false)).map(fill => {
          if (!fill || typeof fill !== 'object' || fill.type !== 'color') return fill;
          return solidPaint(fill);
        });
        const layers = [], sizes = [], origins = [];
        for (const fill of fills) {
          if (fill && typeof fill === 'object') {
            if (fill.type === 'gradient') {
              const image = presentation(() => renderGradientPaint(paints.get(fill)));
              if (image) { layers.push(`url("data:image/svg+xml,${encodeURIComponent(image)}")`); sizes.push('100% 100%'); origins.push('border-box'); }
              continue;
            }
            if (fill.type === 'mesh_gradient') {
              const image = presentation(() => renderMeshPaint(paints.get(fill), { budget: meshBudget }));
              if (image) {
                const url = `url("data:image/png;base64,${Buffer.from(image.bytes).toString('base64')}")`;
                if (url.length > 16000) error('Mesh image exceeds the native declaration budget.', { nodeId: item.provenance.sourceId }, 'UNSUPPORTED_PEN_RENDER');
                layers.push(url); sizes.push('100% 100%'); origins.push('border-box');
              }
              continue;
            }
            if (fill.type !== 'image' || typeof fill.url !== 'string' || /[\u0000-\u001f\\]/.test(fill.url) || fill.mode && fill.mode !== 'cover') error('Unsupported PEN image fill.', undefined, 'UNSUPPORTED_PEN_RENDER');
            if (fill.enabled !== false) layers.push(`url(${JSON.stringify(fill.url)})`);
          } else { const value = color(fill); layers.push(`linear-gradient(${value},${value})`); }
          sizes.push('cover'); origins.push('padding-box');
        }
        if (fills.length === 1 && typeof fills[0] === 'string') style['background-color'] = color(fills[0]);
        else if (layers.length) {
          style['background-image'] = layers.reverse().join(','); style['background-size'] = sizes.reverse().join(','); style['background-origin'] = origins.reverse().join(','); style['background-position'] = 'center'; style['background-repeat'] = 'no-repeat';
          if (fills.length > 1) warn('FILL_ORDER_POLICY', 'Fill arrays paint first-to-last, with later layers on top; reference rendering remains required.', item.provenance.sourceId);
        }
      }
    }
    const stroke = p.stroke === undefined ? null : solidPaint(p.stroke);
    if (stroke !== null) {
      if (item.type === 'polygon') error('Polygon strokes require a separately admitted alignment/geometry policy.', undefined, 'UNSUPPORTED_PEN_RENDER');
      if (item.type === 'ellipse' && p.strokeAlignment !== undefined && !['inner', 'outer'].includes(p.strokeAlignment)) error('Unsupported PEN ellipse stroke alignment.', undefined, 'UNSUPPORTED_PEN_RENDER');
      if (item.type === 'ellipse' && p.strokeWidth && typeof p.strokeWidth === 'object') error('Ellipse strokes require one scalar width.', undefined, 'UNSUPPORTED_PEN_RENDER');
      if (tag === 'svg') { attrs.stroke = solidPaint(p.stroke, literalColor); if (p.strokeWidth !== undefined) attrs['stroke-width'] = String(number(p.strokeWidth)); }
      else if (item.type === 'ellipse') {
        const width = number(p.strokeWidth ?? 1);
        if (!Number.isFinite(width) || width < 0 || width > 16384) error('Unsupported PEN ellipse stroke width.', undefined, 'UNSUPPORTED_PEN_RENDER');
        // Border/outline widths snap to device pixels; shadow rings retain fractional strokes.
        style['box-shadow'] = `${p.strokeAlignment === 'outer' ? '' : 'inset '}0 0 0 ${width}px ${stroke}`;
      }
      else {
        const widths = p.strokeWidth ?? 1;
        if (typeof widths === 'object' && widths !== null) for (const [side, value] of Object.entries(widths)) {
          if (!['top', 'right', 'bottom', 'left'].includes(side)) error('Unsupported PEN stroke side.', undefined, 'UNSUPPORTED_PEN_RENDER');
          style[`border-${side}`] = `${px(value)} solid ${stroke}`;
        } else style.border = `${px(widths)} solid ${stroke}`;
      }
    }
    if (p.effect && p.effect.enabled !== false) {
      if (p.effect.type === 'shadow' && p.effect.shadowType === 'outer') {
        const shadow = `${px(p.effect.offset?.x ?? 0)} ${px(p.effect.offset?.y ?? 0)} ${px(p.effect.blur ?? 0)} ${color(p.effect.color)}`;
        style['box-shadow'] = style['box-shadow'] ? `${style['box-shadow']},${shadow}` : shadow;
      }
      else if (p.effect.type === 'blur') {
        const radius = number(p.effect.radius);
        if (!Number.isFinite(radius) || radius < 0 || radius > 16384) error('Unsupported PEN blur radius.', undefined, 'UNSUPPORTED_PEN_RENDER');
        style.filter = `blur(${radius}px)`;
      } else warn('UNSUPPORTED_EFFECT', 'This effect is retained in source but not rendered.', item.provenance.sourceId);
    }
    if (web.tag !== undefined) {
      if (tag === 'svg' && web.tag !== 'svg') error('SVG primitives cannot change their root tag.', undefined, 'UNSUPPORTED_PEN_RENDER');
      tag = web.tag;
    }
    attrs = { ...attrs, ...web.attrs, 'data-pen-style': styleKey(style) };
    if (item.children.length && item.type !== 'frame') error('Children on this PEN primitive are outside the observed profile.', undefined, 'UNSUPPORTED_PEN_RENDER');
    if (item.children.length) children.push(...item.children.map(child => render(child, flow || 'none')));
    const metadata = { ...web.metadata, ...(typeof p.name === 'string' ? { name: p.name } : {}), pen: origin };
    return add({ id, type: 'element', tag, attrs, className: web.className || '', style: web.style || {}, children, metadata }, origin);
  };
  const rootIdView = render(root, null, true);
  const rawRoot = project.source.children.find(node => node.id === rootId);
  const htmlRoot = root.properties.divlet?.html && typeof root.properties.divlet.html === 'object';
  let measured;
  const validViewport = value => typeof value === 'number' && value >= 1 && value <= 16384;
  const viewport = (key, fallback) => {
    const raw = htmlRoot ? rawRoot.divlet.viewport[key] : root.properties[key];
    const value = typeof raw === 'string' && raw.startsWith('$') ? number(raw) : raw;
    if (validViewport(value)) return value;
    if (!htmlRoot && measureViewport) {
      measured ??= measureViewport(rootId) ?? {};
      if (validViewport(measured[key])) return measured[key];
    }
    warn('AUTO_VIEWPORT', 'No supported intrinsic layer bounds were available; a temporary viewport is used.', rootId);
    return fallback;
  };
  if (icons) warn('ICON_LIBRARY_POLICY', 'Peen supplies the packaged Lucide glyph; the PEN document does not pin a library version.', rootId);
  const name = String(root.properties.name || rootId).slice(0, 512);
  const css = `${icons ? `/*! ${iconLicense().replaceAll('*/', '* /')}*/\n` : ''}html,body{margin:0;padding:0;font-family:system-ui,sans-serif}*{box-sizing:border-box}\n${[...styles.values()].map(({ key, declarations }) => `[data-pen-style="${key}"]{${declarations}}`).join('\n')}\n${includeProjectCss ? settings.css : ''}`;
  const document = validateDocument({ schemaVersion: 1, id: `pen-${digest(rootId)}`, name, version: 1, rootId: rootIdView, artboard: { x: rawRoot.x === undefined ? 0 : number(rawRoot.x), y: rawRoot.y === undefined ? 0 : number(rawRoot.y), width: viewport('width', 1280), height: viewport('height', 800) }, nodes, tokens: settings.tokens, css, metadata: { ...root.properties.divlet?.metadata, pen: { rootId, projection: true, presentation: htmlRoot ? 'html' : 'native', ...(htmlRoot ? { viewport: { width: rawRoot.divlet.viewport.width, height: rawRoot.divlet.viewport.height }, viewportEditable: ['frame', 'text', 'rectangle'].includes(rawRoot.type) && !!rawRoot.divlet?.html } : {}), intrinsicHeight: htmlRoot ? rawRoot.divlet.viewport.height === 'content' : root.type === 'frame' && ['auto', 'fit'].includes(root.layout.height.mode) } } }, { limits: PROJECTION_LIMITS });
  return { format: 'pen-projection', document, provenance, diagnostics };
}

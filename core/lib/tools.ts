/*
 * Owns: the portable half of the capability contract — the host-neutral parameter schema and its JSON Schema/TypeBox
 * renderings, the agent result vocabulary, the runtime interface a tool runs against and the canonical tool list. Excludes:
 * sessions, board discovery and anything that needs Node; `contract.ts` adds those and re-exports this module, so every host
 * (Pi, MCP, CLI, the browser board) describes and runs the same tools from this one list.
 */

/* ---- parameters: one description, rendered per host ------------------------------------------------ */

/**
 * The host-neutral schema. A tool's parameters are written once in this form; each host renders it — Pi as TypeBox, MCP as
 * JSON Schema — so a plugin or adapter that adds a tool describes it here and nowhere else.
 */
interface SchemaBase { optional?: boolean; description?: string }
export type Schema =
  | (SchemaBase & { kind: 'string'; maxLength?: number; minLength?: number })
  | (SchemaBase & { kind: 'integer'; minimum?: number; maximum?: number })
  | (SchemaBase & { kind: 'number'; minimum?: number; maximum?: number })
  | (SchemaBase & { kind: 'boolean' })
  | (SchemaBase & { kind: 'oneOf'; values: readonly string[] })
  | (SchemaBase & { kind: 'object'; properties: Record<string, Schema> | null })
  | (SchemaBase & { kind: 'array'; items: Schema; maxItems?: number })
  | (SchemaBase & { kind: 'union'; variants: Schema[] })
  | (SchemaBase & { kind: 'any' })
  | (SchemaBase & { kind: 'null' });
/** One tool's parameters, by name. */
export type ToolParameters = Record<string, Schema>;
/** JSON Schema as a host asks for it (the shape MCP `tools/list` answers). */
export type JsonSchema = Record<string, any>;

/** A host-neutral schema: the tool list is written once, Pi and MCP render it. */
export const S = {
  string: (options: Omit<Extract<Schema, { kind: 'string' }>, 'kind'> = {}): Schema => ({ kind: 'string', ...options }),
  integer: (options: Omit<Extract<Schema, { kind: 'integer' }>, 'kind'> = {}): Schema => ({ kind: 'integer', ...options }),
  number: (options: Omit<Extract<Schema, { kind: 'number' }>, 'kind'> = {}): Schema => ({ kind: 'number', ...options }),
  boolean: (options: Omit<Extract<Schema, { kind: 'boolean' }>, 'kind'> = {}): Schema => ({ kind: 'boolean', ...options }),
  /** One of a fixed set of strings. */
  oneOf: (values: readonly string[], options: Omit<Extract<Schema, { kind: 'oneOf' }>, 'kind' | 'values'> = {}): Schema => ({ kind: 'oneOf', values, ...options }),
  /** An object with these properties (`null` shape: any object). */
  object: (properties: Record<string, Schema> | null = null, options: Omit<Extract<Schema, { kind: 'object' }>, 'kind' | 'properties'> = {}): Schema => ({ kind: 'object', properties, ...options }),
  array: (items: Schema, options: Omit<Extract<Schema, { kind: 'array' }>, 'kind' | 'items'> = {}): Schema => ({ kind: 'array', items, ...options }),
  union: (variants: Schema[], options: Omit<Extract<Schema, { kind: 'union' }>, 'kind' | 'variants'> = {}): Schema => ({ kind: 'union', variants, ...options }),
  any: (options: Omit<Extract<Schema, { kind: 'any' }>, 'kind'> = {}): Schema => ({ kind: 'any', ...options }),
};
export const optional = (schema: Schema): Schema => ({ ...schema, optional: true });
export const nullable = (schema: Schema): Schema => ({ kind: 'union', variants: [schema, { kind: 'null' }], ...(schema.description ? { description: schema.description } : {}) });

/** A JSON Schema property for one parameter (the shape MCP asks for). */
export function propertySchema(schema: Schema): JsonSchema {
  switch (schema.kind) {
    case 'string': return { type: 'string', ...(schema.maxLength ? { maxLength: schema.maxLength } : {}), ...(schema.minLength ? { minLength: schema.minLength } : {}), ...(schema.description ? { description: schema.description } : {}) };
    case 'integer': return { type: 'integer', ...(schema.minimum !== undefined ? { minimum: schema.minimum } : {}), ...(schema.maximum !== undefined ? { maximum: schema.maximum } : {}), ...(schema.description ? { description: schema.description } : {}) };
    case 'number': return { type: 'number', ...(schema.minimum !== undefined ? { minimum: schema.minimum } : {}), ...(schema.maximum !== undefined ? { maximum: schema.maximum } : {}), ...(schema.description ? { description: schema.description } : {}) };
    case 'boolean': return { type: 'boolean', ...(schema.description ? { description: schema.description } : {}) };
    case 'oneOf': return { type: 'string', enum: schema.values, ...(schema.description ? { description: schema.description } : {}) };
    case 'object': {
      if (schema.properties === null) return { type: 'object', additionalProperties: true, ...(schema.description ? { description: schema.description } : {}) };
      const shape = Object.fromEntries(Object.entries(schema.properties).map(([name, item]) => [name, propertySchema(item)]));
      const required = Object.entries(schema.properties).filter(([, item]) => !item.optional).map(([name]) => name);
      return { type: 'object', properties: shape, ...(required.length ? { required } : {}), additionalProperties: false, ...(schema.description ? { description: schema.description } : {}) };
    }
    case 'array': return { type: 'array', items: propertySchema(schema.items), ...(schema.maxItems !== undefined ? { maxItems: schema.maxItems } : {}), ...(schema.description ? { description: schema.description } : {}) };
    case 'null': return { type: 'null' };
    case 'union': return { anyOf: schema.variants.map(propertySchema), ...(schema.description ? { description: schema.description } : {}) };
    default: return schema.description ? { description: schema.description } : {};
  }
}

/** The `inputSchema` of a tool for MCP (`tools/list`). */
export function inputSchema(tool: Tool): JsonSchema {
  const shape = Object.fromEntries(Object.entries(tool.parameters).map(([name, schema]) => [name, propertySchema(schema)]));
  const required = Object.entries(tool.parameters).filter(([, schema]) => !schema.optional).map(([name]) => name);
  return { type: 'object', properties: shape, ...(required.length ? { required } : {}), additionalProperties: false };
}

/** The subset of TypeBox a host needs to render the schema; the Pi adapter passes the real module. */
export interface TypeBoxApi {
  String(options?: Record<string, unknown>): unknown;
  Integer(options?: Record<string, unknown>): unknown;
  Number(options?: Record<string, unknown>): unknown;
  Boolean(options?: Record<string, unknown>): unknown;
  Literal(value: string): unknown;
  Union(items: unknown[], options?: Record<string, unknown>): unknown;
  Object(properties: Record<string, unknown>, options?: Record<string, unknown>): unknown;
  Record(key: unknown, value: unknown, options?: Record<string, unknown>): unknown;
  Array(items: unknown, options?: Record<string, unknown>): unknown;
  Null(): unknown;
  Unknown(options?: Record<string, unknown>): unknown;
  Optional(item: unknown): unknown;
}

/** The same schema as TypeBox types, for the Pi extension. */
export function toTypeBox(schema: ToolParameters, Type: TypeBoxApi): unknown {
  const convert = (item: Schema): unknown => {
    const desc = item.description ? { description: item.description } : {};
    let next;
    switch (item.kind) {
      case 'string': next = Type.String({ ...(item.maxLength ? { maxLength: item.maxLength } : {}), ...(item.minLength ? { minLength: item.minLength } : {}), ...desc }); break;
      case 'integer': next = Type.Integer({ ...(item.minimum !== undefined ? { minimum: item.minimum } : {}), ...(item.maximum !== undefined ? { maximum: item.maximum } : {}), ...desc }); break;
      case 'number': next = Type.Number({ ...(item.minimum !== undefined ? { minimum: item.minimum } : {}), ...(item.maximum !== undefined ? { maximum: item.maximum } : {}), ...desc }); break;
      case 'boolean': next = Type.Boolean(desc); break;
      case 'oneOf': next = Type.Union(item.values.map(value => Type.Literal(value)), desc); break;
      case 'object': next = item.properties === null ? Type.Record(Type.String(), Type.Unknown(), desc) : Type.Object(Object.fromEntries(Object.entries(item.properties).map(([name, child]) => [name, convert(child)])), { additionalProperties: false, ...desc }); break;
      case 'array': next = Type.Array(convert(item.items), { ...(item.maxItems !== undefined ? { maxItems: item.maxItems } : {}), ...desc }); break;
      case 'null': next = Type.Null(); break;
      case 'union': next = Type.Union(item.variants.map(convert), desc); break;
      default: next = Type.Unknown(desc); break;
    }
    return item.optional ? Type.Optional(next) : next;
  };
  return Type.Object(Object.fromEntries(Object.entries(schema).map(([name, item]) => [name, convert(item)])));
}

/* ---- results: one vocabulary for every host -------------------------------------------------------- */

const RENAMED: Record<string, string> = { documentId: 'frameId', documentIds: 'frameIds', documents: 'frames', document: 'frame' };
const VERBATIM = new Set(['nodes', 'descendants', 'metadata', 'tokens', 'assets', 'variables', 'theme', 'attrs', 'style', 'frontmatter', 'config']);
export const LARGE_FRAME_BYTES = 60_000;
export const MAX_AGENT_CHANGED_IDS = 25;

/** Declared font families visible in project CSS (`@font-face`) or `--font-*` tokens. */
export function declaredFontFamilies(project: any): string[] {
  const families = new Set<string>();
  const css = typeof project?.css === 'string' ? project.css : '';
  for (const match of css.matchAll(/@font-face\b[^{]*\{([^}]*)\}/gi)) {
    const family = /\bfont-family\s*:\s*([^;}\n]+)/i.exec(match[1] ?? '');
    if (family?.[1]) {
      const cleaned = family[1].trim().replace(/^['"]|['"]$/g, '').trim();
      if (cleaned) families.add(cleaned);
    }
  }
  const tokens = project?.tokens;
  if (tokens && typeof tokens === 'object') {
    for (const [key, value] of Object.entries(tokens)) {
      if (!key.startsWith('--font-') || typeof value !== 'string') continue;
      const primary = value.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '').trim();
      if (primary) families.add(primary);
    }
  }
  return [...families];
}

/** Filter a preview observation without dropping viewport metrics, truncation flags or full-frame issues. */
export function shapePreview(result: any, { ids, depth, issuesOnly, document }: { ids?: string[]; depth?: number; issuesOnly?: boolean; document?: any } = {}): any {
  const observation = result?.observation;
  if (!observation || typeof observation !== 'object') return result;
  if (issuesOnly) {
    const { nodes: _nodes, ...summary } = observation;
    return { ...result, observation: summary };
  }
  let nodes = Array.isArray(observation.nodes) ? observation.nodes : [];
  if (Array.isArray(ids) && ids.length) {
    const wanted = new Set(ids);
    nodes = nodes.filter((node: any) => wanted.has(node.id));
  }
  if (typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 && document?.nodes && document?.rootId) {
    const allowed = new Set<string>();
    const walk = (id: string, level: number) => {
      if (allowed.has(id)) return;
      allowed.add(id);
      if (level >= depth) return;
      const node = document.nodes[id];
      if (node?.type === 'element' && Array.isArray(node.children)) {
        for (const child of node.children) walk(child, level + 1);
      }
    };
    walk(document.rootId, 0);
    nodes = nodes.filter((node: any) => allowed.has(node.id));
  }
  if (nodes === observation.nodes) return result;
  return { ...result, observation: { ...observation, nodes } };
}

/** Trim noisy leaf IDs on large structural inserts while keeping inserted roots (`ids`) and exact counts. */
export function compactEditResult(result: any): any {
  if (!result || !Array.isArray(result.changedNodeIds) || result.changedNodeIds.length <= MAX_AGENT_CHANGED_IDS) return result;
  const roots = Array.isArray(result.ids) ? result.ids : [];
  const preview = [...new Set([...roots, ...result.changedNodeIds])].slice(0, MAX_AGENT_CHANGED_IDS);
  return { ...result, changedNodeIds: preview, changedNodeCount: result.changedNodeIds.length, changedNodeIdsTruncated: true };
}

/** Shape any agent tool result into content blocks, lifting a raster `image` payload into a native image block. */
export function toolContent(value: unknown): { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; details: unknown } {
  const shown = forAgent(value) as Record<string, any> | null;
  if (shown && typeof shown === 'object' && shown.image && shown.image.type === 'image' && typeof shown.image.data === 'string' && typeof shown.image.mimeType === 'string') {
    const { image, ...meta } = shown;
    return {
      content: [
        { type: 'text', text: JSON.stringify(meta, null, 2) },
        { type: 'image', data: image.data, mimeType: image.mimeType },
      ],
      details: meta,
    };
  }
  return { content: [{ type: 'text', text: JSON.stringify(shown, null, 2) }], details: shown };
}

/** Rename document → frame in tool results, leaving user data (node maps, metadata…) untouched. */
export function forAgent(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) return value.map(item => forAgent(item));
  if (!value || typeof value !== 'object' || (key !== undefined && VERBATIM.has(key))) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, item]) => [RENAMED[name] ?? name, forAgent(item, name)]));
}

/** The project view for an agent: what it needs to choose a frame, without file paths, user-only host controls or one line per use. */
export function compactProject(info: any): any {
  if (!Array.isArray(info?.documents)) return info;
  const { documents, clientPlugins, stateVersion, agent, project, ...rest } = info;
  const compactAgent = agent && typeof agent === 'object'
    ? Object.fromEntries(Object.entries(agent).filter(([key]) => key !== 'controls'))
    : agent;
  const fonts = project && typeof project === 'object' ? declaredFontFamilies(project) : [];
  const compactProj = project && typeof project === 'object'
    ? { ...project, ...(fonts.length ? { fonts } : {}) }
    : project;
  return {
    ...rest,
    ...(compactProj !== undefined ? { project: compactProj } : {}),
    ...(compactAgent !== undefined ? { agent: compactAgent } : {}),
    documents: (documents as any[]).map(({ id, name, version, artboard, instances, uses, usedBy, components, metadata }) => ({
      id, name, version, artboard, instances,
      ...(components?.length ? { components } : {}),
      ...(uses?.length ? { usesFramesOf: [...new Set((uses as unknown[]).map(ref => String(ref).split('/')[0]))], componentUses: uses.length } : {}),
      ...(usedBy?.length ? { usedBy } : {}),
      ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
    })),
  };
}

/** Components with their name and overridable texts, only the first few places used and a count. */
export function compactComponents(result: any): any {
  if (!Array.isArray(result?.components)) return result;
  return {
    ...result,
    components: (result.components as any[]).map(component => {
      const places = Array.isArray(component.instances) ? component.instances : [];
      if (places.length <= 5) return component;
      return { ...component, instances: places.slice(0, 5), instanceCount: places.length, instancesNote: 'Only the first 5 places are listed; read a frame (view:nodes, query) to find the others.' };
    }),
  };
}

/** An outline of a frame model: ids, tags, names and the start of text, three levels deep, with counts where it is cut. */
export function outlineOf(model: any, bytes: number): Record<string, unknown> {
  const nodes = model.nodes || {};
  const walk = (id: string, depth: number): Record<string, any> | null => {
    const node = nodes[id];
    if (!node) return null;
    if (node.type === 'text') return { id, text: String(node.content || '').slice(0, 40) };
    if (node.type === 'ref') return { id, ref: node.ref };
    const entry: Record<string, any> = { id, tag: node.tag };
    if (node.metadata?.name) entry.name = node.metadata.name;
    const kids = node.children || [];
    if (depth >= 3) { if (kids.length) entry.children = kids.length; return entry; }
    entry.children = kids.slice(0, 12).map((child: string) => walk(child, depth + 1)).filter(Boolean);
    if (kids.length > 12) entry.more = kids.length - 12;
    return entry;
  };
  return {
    documentId: model.id, version: model.version, name: model.name, artboard: model.artboard, large: true, bytes, nodes: Object.keys(nodes).length,
    outline: walk(model.rootId, 0),
    hint: `This frame is large (${Math.round(bytes / 1000)} KB). Read parts with view:nodes (ids, query, depth) or pass full:true to get the whole model.`,
  };
}

/* ---- the tools ------------------------------------------------------------------------------------ */

const VIEWS = ['project', 'frame', 'nodes', 'components', 'selection', 'preview', 'screenshot', 'diagnostics', 'site', 'history'];
const FRAME_ACTIONS = ['create', 'duplicate', 'delete', 'fitHeight'];
const EDIT_OPS = ['insert', 'replace', 'move', 'duplicate', 'remove', 'text', 'wrap', 'unwrap', 'detach', 'rename'];

/* ---- the contract's own types ---------------------------------------------------------------------- */

/** What a tool may ask of the board it runs on. `any` results are the runtime's own shapes, shaped for agents below. */
export interface BoardRuntime {
  info(): any;
  read(query: Record<string, unknown>): any;
  patch(args: Record<string, unknown>): Promise<any>;
  edit(args: Record<string, unknown>): Promise<any>;
  undo(args: Record<string, unknown>): Promise<any>;
  redo(args: Record<string, unknown>): Promise<any>;
  create(args: Record<string, unknown>): Promise<any>;
  getEntry(documentId: string): any;
  render(documentId: string): any;
  createArtboard(args: Record<string, unknown>): Promise<any>;
  removeDocument(args: Record<string, unknown>): Promise<any>;
  frame(args: Record<string, unknown>): Promise<any>;
  mark(args: Record<string, unknown>): any;
  close(): Promise<void>;
  [key: string]: any;
}
/** The context a tool runs with: the board that owns the project. */
export interface ToolContext { runtime: BoardRuntime }
/** One capability: named, described and parameterised once, rendered by every host. */
export interface Tool {
  name: string;
  /** Legacy spellings accepted by dispatch, omitted from canonical host listings. */
  aliases?: readonly string[];
  /** Short human title (absent on hidden tools). */
  title?: string;
  kind: 'open' | 'runtime';
  description: string;
  /** One line a host may advertise instead of the description. */
  snippet?: string;
  hidden?: boolean;
  parameters: ToolParameters;
  /** Absent for `divlet_open`, which the session handles itself. */
  run?(context: ToolContext, params: any): any;
}
/** A runtime is required for every tool but `divlet_open`; the session resolves it before running one. */
export const TOOLS: Tool[] = [
  {
    name: 'divlet_open',
    aliases: ['open_divlet'],
    title: 'Open divlet',
    kind: 'open',
    description: 'Open a layout project and start its local board: returns the board URL, the project version and the frames with their versions. A project is one .divlet file holding every frame (HTML elements, classes and CSS), component, shared token and CSS; generated pages live in .divlet/<name>/. path may be a .divlet file, an importable foreign file (an installed importer can convert it into a sibling .divlet without editing the original) or a folder/collection; collections return projects with absolute file targets and a launcher URL, and a project is selected by passing its file as path. An empty folder creates a Divlet project.divlet; createDemo controls its starter frame (false leaves zero frames). Without path the current directory is used. Reuses an open project — including one another client already opened. Optionally add a frame with document (a frame model) without overwriting an existing one.',
    snippet: 'Open a divlet layout project and get its board URL. Load the divlet skill for the workflow.',
    parameters: {
      path: optional(S.string({ description: 'Project .divlet file (or a supported foreign source or a static .html page) or collection folder, relative to the client\'s working directory; defaults to it.' })),
      cwd: optional(S.string({ description: 'Same as path (older name).' })),
      port: optional(S.integer({ minimum: 0, maximum: 65535 })),
      createDemo: optional(S.boolean({ description: 'Seed a starter frame only when an ordinary source is missing. Default true; false creates an empty Divlet project.' })),
      document: optional(S.object()),
    },
  },
  {
    name: 'divlet_read',
    aliases: ['read_divlet'],
    title: 'Read divlet',
    kind: 'runtime',
    description: 'Read the project. view:project (default) lists frames with versions and sizes, which frames provide the components each one uses (view:components lists the components) and the shared state; view:frame returns one frame model; view:nodes returns nodes of a frame (ids, query, depth, limit) with parent and ancestors; view:components lists every component as "frameId/nodeId" with its name, the text node IDs an instance can override and where it is used; view:selection is what the user selected on the board; view:preview is measured geometry of the rendered page (node rects, overflow flags, full-frame issues, contentHeight; supports ids, depth, issuesOnly, wait); view:screenshot renders a PNG capture of the frame from its live board URL (optional width, height, full for fullPage) when a local renderer is available; view:history is the action log (since = sequence number); view:diagnostics lists file problems; view:site describes the Markdown site (route = one composed page). Read a frame before patching it.',
    snippet: 'Inspect frames, nodes, components, the user selection and rendered geometry.',
    parameters: {
      projectId: optional(S.string()),
      view: optional(S.oneOf(VIEWS)),
      frameId: optional(S.string({ description: 'Frame to read; defaults to the selected or first frame.' })),
      since: optional(S.integer({ minimum: 0, description: 'For view:history, only return changes with a higher seq.' })),
      route: optional(S.string({ description: 'For view:site, a site path such as /guide/start/; omit to inspect the site configuration and content tree.' })),
      ids: optional(S.array(S.string(), { maxItems: 100 })),
      query: optional(S.string({ description: 'Case-insensitive node id, tag, text, class or metadata search.' })),
      depth: optional(S.integer({ minimum: 0, maximum: 8 })),
      limit: optional(S.integer({ minimum: 1, maximum: 100 })),
      issuesOnly: optional(S.boolean({ description: 'For view:preview: return viewport/content metrics and full-frame overflow issues without the nodes array.' })),
      wait: optional(S.boolean({ description: 'For view:preview: wait briefly (up to 2s) for a live board to report the current frame version before returning.' })),
      width: optional(S.integer({ minimum: 1, maximum: 4096, description: 'For view:screenshot: viewport width in CSS px (defaults to the frame artboard width).' })),
      height: optional(S.integer({ minimum: 1, maximum: 4096, description: 'For view:screenshot: viewport height in CSS px (defaults to the frame artboard height).' })),
      full: optional(S.boolean({ description: 'For view:frame: return the whole model even when the frame is large; for view:screenshot: capture the full scrollable page.' })),
    },
    async run({ runtime }: ToolContext, params: any) {
      const { projectId, frameId, view, full, issuesOnly, wait, width, height, ...query } = params;
      if (view === 'screenshot') {
        if (typeof runtime.captureScreenshot !== 'function') {
          throw Object.assign(new Error('Visual screenshot capture is unavailable on this host.'), { code: 'CAPTURE_UNAVAILABLE' });
        }
        return runtime.captureScreenshot({ documentId: frameId, width, height, fullPage: !!full });
      }
      if (view === 'preview' && wait && typeof runtime.waitForObservation === 'function') {
        await runtime.waitForObservation(frameId);
      }
      const result = runtime.read({ ...query, view: view === 'frame' ? 'document' : view, documentId: frameId });
      if (!view || view === 'project') return compactProject(result);
      if (view === 'components') return compactComponents(result);
      if (view === 'preview') {
        const doc = (typeof query.depth === 'number' && result?.documentId && typeof runtime.getEntry === 'function')
          ? runtime.getEntry(result.documentId)?.document
          : undefined;
        return shapePreview(result, { ids: query.ids, depth: query.depth, issuesOnly, document: doc });
      }
      if (view === 'frame' && !full) {
        const bytes = JSON.stringify(result).length;
        if (bytes > LARGE_FRAME_BYTES) return outlineOf(result, bytes);
      }
      return result;
    },
  },
  {
    name: 'divlet_patch',
    aliases: ['patch_divlet'],
    title: 'Patch divlet',
    kind: 'runtime',
    description: 'Apply one atomic, validated partial patch. With frameId: patch that frame (name, head, artboard, nodes, tokens, css, metadata) at its current expectedVersion; nodes are addressed by stable IDs. Without frameId: patch the project (name, tokens, css, metadata, outputDir, assets) at its version. For frame patches objects merge, arrays replace and null removes a property or node. A node accepts tag, className, attrs, style, metadata and text content (a text node: content). Declare styles per element with nodes.<id>.styles = {padding-top:16px, color:#fff, font-family:Inter} as a JSON object of CSS property to value: the active style engine can lower properties into classes; without one they become inline declarations. Null removes a property. className accepts ordinary HTML classes, including utilities when an engine is configured; css accepts authored CSS. The result lists warnings, e.g. classes that do nothing. Components: set reusable:true on an element; an instance is a node { type: ref, ref: frameId/nodeId, descendants: { componentNodeId: { content|text|className|style|attrs|tag } } }; editing a component re-renders every frame that uses it. For inserting, moving, wrapping or removing nodes, divlet_edit is simpler.',
    snippet: 'Atomically change a frame or the shared project tokens/CSS by stable IDs.',
    parameters: {
      projectId: optional(S.string()),
      frameId: optional(S.string({ description: 'Frame to patch. Omit to patch project-level name, tokens, css, metadata, assets or outputDir (null resets its default).' })),
      expectedVersion: S.integer({ minimum: 1, description: 'Current version of the frame (or of the project when frameId is omitted).' }),
      label: optional(S.string({ maxLength: 200, description: 'Short intent shown in the undo menu and action log.' })),
      patch: S.object({
        name: optional(nullable(S.string())),
        head: optional(S.any({ description: 'Frame head patch: description (string, at most 2048 characters), icon (safe URL); objects merge and null removes fields or the whole head.' })),
        artboard: optional(S.object()),
        rootId: optional(S.string()),
        nodes: optional(S.object()),
        tokens: optional(S.object(null, { description: 'CSS custom properties; an installed style engine may also use them to generate utilities.' })),
        css: optional(nullable(S.string({ description: 'Custom CSS — the exception: @keyframes, complex selectors, third-party content. Everything else goes into className.' }))),
        metadata: optional(nullable(S.object())),
        outputDir: optional(nullable(S.string({ description: 'Project-only relative build directory; null resets the source-stem default.' }))),
        assets: optional(nullable(S.object(null, { description: 'Project-only hierarchical resource patch: directories contain canonical base64 Data-URL leaves; null removes a leaf/directory or resets the whole tree. Reference exact declared paths with asset: URIs; read project.resources for payload-free descriptions.' }))),
      }),
    },
    async run({ runtime }: ToolContext, params: any) {
      const { projectId, frameId, ...change } = params;
      if (!frameId) return runtime.patchProject({ ...change, actor: 'agent' });
      return runtime.patch({ ...change, documentId: frameId, actor: 'agent' });
    },
  },
  {
    name: 'divlet_edit',
    aliases: ['edit_divlet'],
    title: 'Edit divlet',
    kind: 'runtime',
    description: 'Apply one operation to a frame by stable node IDs: insert (a preset, spec, html fragment or component instance), replace (swap one node and its subtree with revised spec or html in place), move, duplicate, remove, text, wrap, unwrap, detach (turn an instance into ordinary elements) or rename. Pass expectedVersion from the frame you read and a short label. Insert/replace accept spec (a node spec: tag, className, text, attrs, style, children, or ref for an instance), or html (a foreign fragment; classes, inline styles and safe attributes are kept; data-node-id sets the internal node ID without polluting DOM id; scripts and handlers are dropped; native asset references require spec instead); place insert with parentId plus index, after or before.',
    snippet: 'Insert elements, HTML or component instances; move, duplicate, wrap, unwrap, retext, detach, rename or remove nodes by ID.',
    parameters: {
      projectId: optional(S.string()),
      frameId: S.string(),
      expectedVersion: S.integer({ minimum: 1 }),
      label: optional(S.string({ maxLength: 200, description: 'Short intent shown in the undo menu and action log.' })),
      op: S.object({
        type: S.oneOf(EDIT_OPS),
        id: optional(S.string()),
        ids: optional(S.array(S.string(), { maxItems: 200 })),
        parentId: optional(S.string()),
        index: optional(S.integer({ minimum: 0 })),
        after: optional(S.string({ description: 'Place right after this sibling node.' })),
        before: optional(S.string({ description: 'Place right before this sibling node.' })),
        spec: optional(S.union([S.string(), S.object(), S.array(S.union([S.string(), S.object()]), { maxItems: 100 })], { description: 'Node spec(s) to insert: { preset|tag, className, text, attrs, style, children, ref (an instance of a component) }, or a preset/tag name.' })),
        content: optional(S.string()),
        to: optional(S.string({ description: 'For rename: the new node ID (a letter first, then letters, digits, - _ . : ).' })),
        html: optional(S.string({ maxLength: 524288, description: 'For insert or replace: an HTML fragment instead of spec (classes, inline styles and safe attributes are kept; data-node-id sets an internal node ID and is stripped from DOM output; scripts and handlers are dropped). Use a native spec, not HTML, to reference declared project assets.' })),
      }),
    },
    async run({ runtime }: ToolContext, params: any) {
      const { projectId, frameId, ...change } = params;
      return compactEditResult(await runtime.edit({ ...change, documentId: frameId, actor: 'agent' }));
    },
  },
  {
    name: 'divlet_frame_manage',
    aliases: ['frame_divlet'],
    title: 'Frames of divlet',
    kind: 'runtime',
    description: 'Create, duplicate, delete or fit the height of a frame (an artboard on the board: one page or screen at a viewport width). create: a blank frame (name, width, height, optional rootClassName; placed beside the others unless x/y are given) — fill it with divlet_edit. duplicate: a copy of frameId (optionally renamed or resized, e.g. width 390 for a phone); component reference targets remain shared. delete: remove frameId (refused while other frames use its components). fitHeight: resize frameId to the measured contentHeight of its current fresh preview observation (refuses if no fresh observation is available).',
    snippet: 'Create, duplicate or delete frames (artboards).',
    parameters: {
      projectId: optional(S.string()),
      action: S.oneOf(FRAME_ACTIONS),
      expectedVersion: optional(S.integer({ minimum: 1, description: 'Current version of the frame being duplicated or deleted (not needed for create).' })),
      frameId: optional(S.string({ description: 'For duplicate and delete: the frame to use.' })),
      name: optional(S.string({ maxLength: 512 })),
      width: optional(S.number({ minimum: 1, maximum: 16384, description: 'Viewport width in CSS px: 390 phone, 768 tablet, 1280 laptop, 1440 desktop.' })),
      height: optional(S.number({ minimum: 1, maximum: 16384 })),
      x: optional(S.number()),
      y: optional(S.number()),
      rootClassName: optional(S.string({ description: 'For create: initial className on the new frame root element.' })),
      label: optional(S.string({ maxLength: 200 })),
    },
    async run({ runtime }: ToolContext, params: any) {
      const { action, frameId, expectedVersion, name, width, height, x, y, rootClassName, label } = params;
      if (action === 'delete') {
        if (!frameId) throw Object.assign(new Error('divlet_frame_manage delete needs frameId.'), { code: 'INVALID_ARGUMENT' });
        return runtime.removeDocument({ documentId: frameId, expectedVersion, actor: 'agent', label });
      }
      if (action === 'fitHeight') {
        if (!frameId) throw Object.assign(new Error('divlet_frame_manage fitHeight needs frameId.'), { code: 'INVALID_ARGUMENT' });
        if (!expectedVersion) throw Object.assign(new Error('divlet_frame_manage fitHeight needs expectedVersion.'), { code: 'INVALID_ARGUMENT' });
        if (typeof runtime.waitForObservation === 'function') await runtime.waitForObservation(frameId, 1500);
        const preview = runtime.read({ view: 'preview', documentId: frameId });
        const obs = preview?.observation;
        if (!obs || obs.version !== preview.version || !Number.isFinite(obs.contentHeight) || obs.contentHeight < 1) {
          throw Object.assign(new Error(`No fresh preview observation with contentHeight is available for frame ${frameId}. Show the frame on the board first.`), { code: 'STALE_PREVIEW' });
        }
        const fitted = Math.min(16384, Math.max(1, Math.round(obs.contentHeight)));
        return runtime.patch({ documentId: frameId, expectedVersion, patch: { artboard: { height: fitted } }, actor: 'agent', label: label ?? 'fit height to content' });
      }
      if (action === 'duplicate' && !frameId) throw Object.assign(new Error('divlet_frame_manage duplicate needs frameId.'), { code: 'INVALID_ARGUMENT' });
      const result = await runtime.createArtboard({ name, width, height, x, y, rootClassName, from: action === 'duplicate' ? frameId : undefined, expectedVersion, actor: 'agent', label });
      const rootId = runtime.getEntry?.(result.documentId)?.document?.rootId;
      return { ...result, ...(rootId ? { rootId } : {}), frame: (runtime.info().documents as any[]).find((doc: any) => doc.id === result.documentId) };
    },
  },
  {
    name: 'divlet_undo',
    aliases: ['undo_divlet'],
    title: 'Undo divlet',
    kind: 'runtime',
    description: 'Undo (or redo) the most recent accepted change, optionally only the latest one of a frame. Undo applies the inverse patch, so later unrelated edits stay intact; it fails with CANNOT_UNDO when later changes touched the same content.',
    snippet: 'Undo or redo the latest layout change.',
    parameters: { projectId: optional(S.string()), frameId: optional(S.string()), redo: optional(S.boolean()) },
    run({ runtime }: ToolContext, params: any) {
      return (params.redo ? runtime.redo : runtime.undo).call(runtime, { documentId: params.frameId, actor: 'agent' });
    },
  },
  {
    name: 'divlet_mark',
    aliases: ['mark_divlet'],
    title: 'Mark divlet work area',
    kind: 'runtime',
    description: 'Tell the user where you are about to work: the board animates the area until your turn ends (or you clear it), so they see what is being worked on and why. Call it before a non-trivial change or a long stretch of planning. frameId alone marks the whole frame; nodeIds marks elements inside it (any depth). note is a short human sentence (“restyling the pricing cards”) shown in the agent indicator. A new call replaces earlier marks unless add is true; clear: true removes them. It changes nothing in the project.',
    snippet: 'Announce the frame or elements you are working on; the board animates them.',
    parameters: {
      projectId: optional(S.string()),
      frameId: optional(S.string({ description: 'Frame to mark (required unless clear).' })),
      nodeIds: optional(S.array(S.string(), { maxItems: 50, description: 'Elements to mark; omit to mark the whole frame.' })),
      note: optional(S.string({ maxLength: 120, description: 'What you are about to do, in a few words.' })),
      add: optional(S.boolean({ description: 'Keep earlier marks instead of replacing them.' })),
      clear: optional(S.boolean({ description: 'Remove marks (of frameId, or all).' })),
    },
    run({ runtime }: ToolContext, params: any) {
      if (params.clear) return runtime.clearWork({ documentId: params.frameId });
      if (!params.frameId) throw Object.assign(new Error('divlet_mark needs frameId (or clear: true).'), { code: 'INVALID_ARGUMENT' });
      return runtime.markWork({ documentId: params.frameId, nodeIds: params.nodeIds, note: params.note, add: params.add });
    },
  },
  {
    // Not listed for hosts: it carries the frame model of `divlet_open { document }` to the owning board.
    name: 'create_frame',
    hidden: true,
    kind: 'runtime',
    description: 'Add a frame from a full frame model to the project that owns this board.',
    parameters: { document: S.object() },
    run({ runtime }: ToolContext, params: any) {
      if (!params?.document || typeof params.document !== 'object') throw Object.assign(new Error('create_frame needs a frame document.'), { code: 'INVALID_ARGUMENT' });
      return runtime.create({ document: params.document });
    },
  },
];

export const toolByName: ReadonlyMap<string, Tool> = new Map(TOOLS.flatMap(tool => [tool.name, ...(tool.aliases ?? [])].map(name => [name, tool] as const)));
/** Adapters opt into compatibility registrations only where the host needs a definition to dispatch old calls. */
export function toolList({ hidden = false, aliases = false }: { hidden?: boolean; aliases?: boolean } = {}): Tool[] {
  const tools = TOOLS.filter(tool => hidden || !tool.hidden);
  return aliases ? tools.flatMap(tool => [tool, ...(tool.aliases ?? []).map(name => ({ ...tool, name, description: `Compatibility alias for ${tool.name}. ${tool.description}` }))]) : tools;
}
export const toolNames: Set<string> = new Set(toolByName.keys());

/** Run one runtime tool against a board's runtime (used by the session and by the board's own api/tool route). */
export async function runOnRuntime(name: string, args: unknown, runtime: BoardRuntime): Promise<any> {
  const tool = toolByName.get(name);
  if (!tool || tool.hidden || tool.kind !== 'runtime' || !tool.run) throw Object.assign(new Error(`A board cannot run the tool ${name}.`), { code: 'UNKNOWN_TOOL' });
  return tool.run({ runtime }, args ?? {});
}

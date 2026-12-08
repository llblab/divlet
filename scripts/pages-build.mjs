// One owner of the GitHub Pages public set: the real board as a static application that opens the canonical landing project in
// the visitor's browser and exposes its tools through the page's browser MCP provider. Also the owner of that set's fingerprint
// and byte-for-byte copy. The prepared landing page itself (owned by landing-hash.mjs) travels along under page/.
//
//   node scripts/pages-build.mjs              print the fingerprint
//   node scripts/pages-build.mjs --json       list files and fingerprint
//   node scripts/pages-build.mjs --copy DIR   write the public set into an empty or new DIR
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readProject, expandFrame } from '../core/lib/project.ts';
import { compileClasses } from '../core/lib/engine.ts';
import { safeDirectory } from '../core/lib/output.ts';
import { previewBridge } from '../core/lib/bridge.js';
import { previewBridgeScript } from '../core/lib/browser-preview.ts';
import { plugin as tailwindPlugin } from '../plugins/tailwind/index.js';
import { rendererSource } from '../plugins/tailwind/lib/identity.ts';
import { landingEntries, landingSource } from './landing-hash.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = path.join(root, 'web');
const inspectorModules = tailwindPlugin.capabilities.editorModules;
const clientModules = inspectorModules.map(({ id, entry }) => ({ id, module: `plugins/${id}/${entry}` }));
const text = value => Buffer.from(value, 'utf8');

/** Compiled CSS per token set, from the same engine the local host uses; the browser host serves it without compiling. */
export async function styleSnapshot(source) {
  const { settings, frames } = readProject(JSON.parse(source));
  const lookup = id => frames.find(frame => frame.id === id);
  const groups = new Map();
  for (const frame of frames) {
    const expanded = expandFrame(frame, lookup, settings);
    const key = JSON.stringify(expanded.document.tokens);
    const group = groups.get(key) ?? { tokens: expanded.document.tokens, candidates: new Set() };
    for (const node of Object.values(expanded.document.nodes)) if (node.type === 'element') for (const name of node.className.split(/\s+/)) if (name) group.candidates.add(name);
    groups.set(key, group);
  }
  const entries = [];
  for (const group of groups.values()) {
    const candidates = [...group.candidates].sort();
    entries.push({ tokens: group.tokens, candidates, css: await compileClasses(group.tokens, candidates, root) });
  }
  return { entries };
}

/** The composition bundle: the browser writer, the board ports and the MCP provider. No Node module may reach it. */
async function hostBundle(version, { tailwind = true } = {}) {
  // `tailwind: false` composes the board without the provider: native CSS editing only, for the omitted-provider acceptance run.
  const entry = `
import { startBrowserBoard } from ${JSON.stringify(path.join(root, 'core/lib/browser-board.ts'))};
${tailwind ? `import { createBrowserProvider } from ${JSON.stringify(path.join(root, 'plugins/tailwind/lib/browser.ts'))};` : ''}
const here = new URL('./', import.meta.url);
// The shell loads this bundle as divlet-host.js?v=<publication stamp>, and the project and styles it reads carry the same stamp:
// a shell from the HTTP cache opens the project it was published with, and a new publication gets new URLs. The bridge stays
// unstamped because it is a CSP script source, where a query is ignored.
const stamp = new URL(import.meta.url).search;
${tailwind ? `// The Tailwind provider is composed here, from the renderer source captured at build time: its compiler, stylesheets and identity
// travel together, so the page needs no network, Node backend or remote compiler.
const tailwind = createBrowserProvider(${JSON.stringify(rendererSource())});` : ''}
try {
  await startBrowserBoard({ ${tailwind ? `styleEngine: tailwind, clientPlugins: ${JSON.stringify(clientModules)}, ` : ''}projectUrl: new URL('project.divlet' + stamp, here), stylesUrl: new URL('styles.json' + stamp, here), bridgeUrl: new URL('preview-bridge.js', here), entryFrame: 'index', storageKey: location.pathname + '#landing', file: 'landing.divlet', version: ${JSON.stringify(version)} });
  await import(new URL('./board.js', import.meta.url).href);
} catch (error) {
  // Without its composition the board must not start: it would fall back to native routes that a static host does not have.
  const loading = document.getElementById('loading');
  if (loading) loading.replaceChildren(Object.assign(document.createElement('p'), { className: 'host-error', textContent: 'The board could not start in this browser: ' + (error?.message || error) }));
  throw error;
}
`;
  const result = await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'divlet-host.js', loader: 'js' },
    conditions: ['divlet-source'], bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022', minify: true, metafile: true, legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const inputs = Object.keys(result.metafile.inputs);
  // Only the portable provider modules and the compiler package itself may come from the Tailwind side; the Node wrapper, identity
  // discovery and `@tailwindcss/node` may not.
  const portable = /(?:^|\/)plugins\/tailwind\/lib\/(?:browser|compiler|theme|renderer-source|design-tools|styles)\.(?:js|ts)$/;
  const host = inputs.filter(file => /(?:^|\/)core\/lib\/(?:engine|model-styles|media-type|runtime|server|boards|render|output|static)\.(?:js|ts)$|(?:^|\/)@tailwindcss\//.test(file) || (/(?:^|\/)plugins\/tailwind\//.test(file) && !portable.test(file)));
  if (host.length) throw new Error(`The browser host reached Node/provider modules: ${host.join(', ')}`);
  const external = Object.values(result.metafile.outputs).flatMap(output => output.imports.map(item => item.path));
  if (external.length) throw new Error(`The browser host retained imports: ${external.join(', ')}`);
  return result.outputFiles[0].contents;
}

/** The board's own client files, as the local host serves them: native ES modules and the stylesheet. */
async function clientEntries({ tailwind = true } = {}) {
  const entries = [['board.js', await readFile(path.join(web, 'board.js'))], ['board.css', await readFile(path.join(web, 'board.css'))]];
  for (const name of (await readdir(path.join(web, 'lib'))).sort()) if (name.endsWith('.js')) entries.push([`lib/${name}`, await readFile(path.join(web, 'lib', name))]);
  // Copy the bundled declaration's client modules, never plugins contributed by the surrounding Node process.
  if (tailwind) for (const { id, root: directory } of inspectorModules) {
    for (const name of (await readdir(directory)).sort()) if (name.endsWith('.js')) entries.push([`plugins/${id}/${name}`, await readFile(path.join(directory, name))]);
  }
  return entries;
}

/** The localStorage key the board writes on leaving its entry page or board view (web/lib/store.js `entryView`). */
const ENTRY_VIEW_KEY = "'divlet:entry-view:' + location.pathname";

/** The board shell with the browser host in front of it, an MCP provider hint and a meta CSP (Pages cannot send headers). */
async function shell(stamp) {
  let html = await readFile(path.join(web, 'index.html'), 'utf8');
  if (!html.includes('<script type="module" src="./board.js"></script>')) throw new Error('web/index.html no longer loads ./board.js as expected.');
  if (!html.includes('<body>')) throw new Error('web/index.html no longer has a plain <body> to put the landing cover in.');
  html = html.replace('<script type="module" src="./board.js"></script>', `<script type="module" src="./divlet-host.js?v=${stamp}"></script>`);
  html = html.replace('<title>divlet</title>', '<title>divlet — a layout board for agents</title>');
  // The first paint is the view the visitor last left: the prepared landing as a plain same-site page in front of the board
  // (readable before any module has loaded; board.js removes it once the board shows something else), or, for a visitor who
  // left the board, no cover at all so the board's spinner shows while it starts.
  const cover = `<iframe id="boot-cover" class="boot-cover" src="./page/index.html?v=${stamp}" title="divlet" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"></iframe>`;
  const choose = `<script>try { if (localStorage.getItem(${ENTRY_VIEW_KEY}) === 'board') document.getElementById('boot-cover').remove(); } catch {}</script>`;
  html = html.replace('<body>', `<body>\n    ${cover}\n    ${choose}`);
  // Hashes of every inline script, including the cover choice, so the meta CSP admits exactly these.
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
  // Previews are blob documents that inherit this policy, so it also admits what project pages may load (https images/fonts).
  const csp = `default-src 'self'; script-src 'self' ${inline.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: https:; font-src 'self' data: https:; frame-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  const head = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n    <meta name="browser-mcp" content="browser-mcp/1">\n    <meta name="description" content="divlet, a layout board for agents, running in your browser. Agents connect to this page as an MCP provider: npx -y @divlet/mcp --connect <this page>.">`;
  html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n    ${head}`);
  return text(html);
}

export async function pagesEntries(options = {}) {
  const product = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const source = await readFile(landingSource, 'utf8');
  const styles = text(JSON.stringify(await styleSnapshot(source)));
  const page = (await landingEntries()).filter(([name]) => name !== '.nojekyll').map(([name, bytes]) => [`page/${name}`, bytes]);
  const bridge = text(previewBridgeScript(previewBridge.toString()));
  const host = Buffer.from(await hostBundle(product.version, options));
  const client = await clientEntries(options);
  // One stamp per publication: what the cached shell refers to must come from the same publication.
  const stamp = pagesHash([['project.divlet', text(source)], ['styles.json', styles], ['preview-bridge.js', bridge], ['divlet-host.js', host], ...client, ...page]).slice(0, 12);
  const entries = [
    ['.nojekyll', Buffer.alloc(0)],
    ['index.html', await shell(stamp)],
    ['divlet-host.js', host],
    ['project.divlet', text(source)],
    ['styles.json', styles],
    ['preview-bridge.js', bridge],
    ...client,
    // The prepared landing as a plain page: readable without the board, and the source of truth for search engines.
    ...page,
  ];
  return entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export const pagesHash = entries => {
  const hash = createHash('sha256');
  for (const [name, bytes] of entries) hash.update(name).update('\0').update(bytes).update('\0');
  return hash.digest('hex');
};

export async function copyPages(target, entries) {
  await safeDirectory(path.resolve(target), { create: true });
  for (const [name, bytes] of entries) {
    const destination = path.resolve(target, name);
    if (!destination.startsWith(path.resolve(target) + path.sep)) throw new Error(`Refusing to write outside the target: ${name}`);
    await safeDirectory(path.dirname(destination), { create: true });
    await writeFile(destination, bytes, { flag: 'wx' });
  }
  return entries.map(([name]) => name);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const entries = await pagesEntries(), hash = pagesHash(entries);
  const copy = process.argv.indexOf('--copy');
  if (copy >= 0) {
    const target = process.argv[copy + 1];
    if (!target || target.startsWith('--')) throw new Error('--copy needs a target directory');
    await copyPages(target, entries);
    console.error(`prepared ${entries.length} public file(s) in ${path.resolve(target)}`);
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify({ files: entries.map(([name]) => name), bytes: entries.reduce((sum, [, bytes]) => sum + bytes.length, 0), hash }, null, 2));
  else console.log(hash);
}

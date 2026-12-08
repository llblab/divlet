/* Owns: atomic admission of declarative plugins into the existing domain registries. No provider defaults. */
import path from 'node:path';
import { PLUGIN_API_VERSION } from '../plugin.ts';
import type { DivletPlugin, PluginCapabilities } from '../plugin.ts';
import { exporterList, importerList, importersSelected, registerExporter, registerImporter, seedImporters } from './plugin-registry.ts';
import { registerStyleEngine, seedStyleEngines, styleEngineList, styleEnginesSelected } from './style-engines.ts';
import { HTML_EXTENSIONS } from './html-import.ts';
import { editorModuleIds, registerEditorModule } from './editor-modules.ts';

const installed = new Map<string, DivletPlugin>();
const idPattern = /^[a-z][a-z0-9-]*$/;
const extensionPattern = /^\.[a-z0-9][a-z0-9_-]*$/;
const kindNames = ['importers', 'exporters', 'styleEngines', 'editorModules'] as const;
const styleCallbacks = ['compileClasses', 'unknownClasses', 'createClassResourceMapper', 'customClasses', 'explainClasses', 'suggestClasses', 'warmSuggestions', 'applyStyles', 'declarationClass', 'propertyOfClass'] as const;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clientDirectory(value: unknown): boolean {
  return record(value) && typeof value.entry === 'string' && /^[A-Za-z0-9_-]+\.js$/.test(value.entry)
    && typeof value.root === 'string' && path.isAbsolute(value.root) && value.root.endsWith(path.sep);
}

function admit(plugin: DivletPlugin, defaults: boolean): void {
  const pluginId = record(plugin) && typeof plugin.id === 'string' ? plugin.id : null;
  const fail = (code: string, message: string, details = {}) => {
    throw Object.assign(new Error(`${pluginId ?? 'Plugin'}: ${message}`), { code, details: { pluginId, ...details } });
  };
  if (!pluginId || !idPattern.test(pluginId)) return fail('INVALID_PLUGIN', 'expected a lower-case plugin ID.');
  if (plugin.apiVersion !== PLUGIN_API_VERSION) return fail('PLUGIN_API_INCOMPATIBLE', `requires Plugin API ${String(plugin.apiVersion)}; the host supports ${PLUGIN_API_VERSION}.`, { declared: plugin.apiVersion, supported: PLUGIN_API_VERSION });
  const known = installed.get(pluginId);
  if (known === plugin) return;
  if (known) return fail('PLUGIN_CONFLICT', 'plugin ID is already registered.');
  const capabilities: PluginCapabilities = plugin.capabilities;
  if (!record(plugin.capabilities)) return fail('INVALID_PLUGIN', 'capabilities must be an object.');
  for (const kind of Object.keys(plugin.capabilities)) if (!(kindNames as readonly string[]).includes(kind)) return fail('INVALID_PLUGIN', `unknown capability ${kind}.`, { capability: kind });
  const { importers, exporters, styleEngines, editorModules } = capabilities;
  const claims = new Set([...HTML_EXTENSIONS, '.divlet', ...importerList().flatMap(item => item.extensions)]);
  const used = {
    importers: new Set(importerList().map(item => item.id)),
    exporters: new Set(exporterList().map(item => item.id)),
    styleEngines: new Set(styleEngineList().map(item => item.id)),
    editorModules: new Set(editorModuleIds()),
  };
  let count = 0;
  for (const kind of kindNames) {
    const items: unknown = plugin.capabilities[kind];
    if (items === undefined) continue;
    if (!Array.isArray(items)) return fail('INVALID_PLUGIN', `${kind} must be an array.`, { capability: kind });
    for (const item of items as unknown[]) {
      if (!record(item) || typeof item.id !== 'string' || !idPattern.test(item.id)) return fail('INVALID_PLUGIN', `${kind} needs a lower-case provider ID.`, { capability: kind });
      const details = { capability: kind, providerId: item.id };
      const invalid = (message: string) => fail('INVALID_PLUGIN', message, details);
      if (used[kind].has(item.id)) return fail('PLUGIN_CONFLICT', `${kind} ID ${item.id} is already registered.`, details);
      used[kind].add(item.id);
      count++;
      if ((kind === 'importers' || kind === 'exporters') && (typeof item.label !== 'string' || !item.label.trim())) return invalid(`${kind} needs a label.`);
      if (kind === 'importers') {
        if (!Array.isArray(item.extensions) || !item.extensions.length || item.extensions.some(ext => typeof ext !== 'string' || !extensionPattern.test(ext))) return invalid('importers need lower-case file extensions.');
        if (typeof item.claims !== 'function' || typeof item.convert !== 'function' || ['detach', 'page', 'summarize'].some(key => item[key] !== undefined && typeof item[key] !== 'function')) return invalid('invalid importer callbacks.');
        if (item.listed !== undefined && item.listed !== false) return invalid('listed must be false or omitted.');
        for (const extension of item.extensions as string[]) {
          if (claims.has(extension)) return fail('PLUGIN_CONFLICT', `import extension ${extension} is already claimed or reserved.`, { ...details, extension });
          claims.add(extension);
        }
      } else if (kind === 'exporters') {
        if (typeof item.export !== 'function' || typeof item.extension !== 'string' || !extensionPattern.test(item.extension) || typeof item.mime !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(item.mime)) return invalid('exporters need an export function, safe extension and MIME type.');
      } else if (kind === 'styleEngines') {
        if (styleCallbacks.some(key => item[key] !== undefined && typeof item[key] !== 'function')) return invalid('invalid style-engine callbacks.');
        if (item.version !== undefined && (typeof item.version !== 'string' || !item.version)) return invalid('invalid renderer version.');
        if (item.client !== undefined) {
          if (!clientDirectory(item.client)) return invalid('client needs a plain JavaScript file name and an absolute directory ending in a separator.');
          if (used.editorModules.has(item.id)) return fail('PLUGIN_CONFLICT', `editor module ID ${item.id} is already registered.`, details);
        }
        if (!item.client && !styleCallbacks.some(key => typeof item[key] === 'function')) return invalid('style engines must provide a capability.');
      } else {
        if (!clientDirectory(item) || item.styleEngine !== undefined && (typeof item.styleEngine !== 'string' || !used.styleEngines.has(item.styleEngine))) {
          return invalid('editor modules need a plain JavaScript file name, an absolute directory ending in a separator and, if paired, an installed or co-declared engine ID.');
        }
        // A co-declared module may also be exposed through its own engine's legacy client field.
        const alias = styleEngines?.find(engine => engine.id === item.id)?.client;
        if (alias && (item.styleEngine !== item.id || alias.entry !== item.entry || alias.root !== item.root)) {
          return fail('PLUGIN_CONFLICT', `editor module ID ${item.id} is already claimed by a legacy client.`, details);
        }
      }
    }
  }
  if (!count) return fail('INVALID_PLUGIN', 'at least one capability is required.');

  // Preflight above is complete; no contribution is installed on refusal.
  if (defaults) {
    if (importers) seedImporters([...importers]);
    if (styleEngines) seedStyleEngines([...styleEngines]);
  } else {
    for (const importer of importers ?? []) registerImporter(importer);
    for (const engine of styleEngines ?? []) registerStyleEngine(engine);
  }
  for (const exporter of exporters ?? []) registerExporter(exporter);
  for (const module of editorModules ?? []) registerEditorModule(module);
  installed.set(pluginId, plugin);
}

/** Install into this Node host. Register trusted code during startup, before opening projects. */
export const registerPlugin = (plugin: DivletPlugin): void => admit(plugin, false);

/** Default facade bootstrap: do not override the host's earlier selection, including an explicit empty one. */
export function registerDefaultPlugin(plugin: DivletPlugin & { capabilities: Pick<PluginCapabilities, 'importers' | 'styleEngines'> }): void {
  const { importers, styleEngines } = plugin.capabilities;
  if ((importers && importersSelected()) || (styleEngines && styleEnginesSelected())) return;
  admit(plugin, true);
}

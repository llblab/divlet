import { definePlugin, PLUGIN_API_VERSION } from '@divlet/core/plugin';
import type { DivletPlugin, SourceBytes } from '@divlet/core/plugin';

// A TypeScript author gets one contextual type per capability, with no Node-specific source byte type.
const plugin = definePlugin({
  id: 'types',
  apiVersion: PLUGIN_API_VERSION,
  capabilities: {
    importers: [{ id: 'example', label: 'Example', extensions: ['.example'], async claims() { return false; }, convert(bytes, { name }) {
      const source: SourceBytes = bytes;
      return { text: `${name}: ${new TextDecoder().decode(source)}` };
    } }],
    exporters: [{ id: 'example', label: 'Example', extension: '.example', mime: 'text/plain', export: ({ project }) => ({ name: project.name, bytes: 'example' }) }],
    styleEngines: [{ id: 'example', compileClasses: async (_tokens, names) => names.join(' ') }],
    editorModules: [{ id: 'example', entry: 'index.js', root: '/example/' }],
  },
});
const exact: 'types' = plugin.id;
const publicContract: DivletPlugin = plugin;
void [exact, publicContract];

// @ts-expect-error API version mismatch is also catchable before runtime for typed plugins.
definePlugin({ ...plugin, apiVersion: 2 });

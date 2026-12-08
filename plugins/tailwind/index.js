// Entry point only: the Tailwind style engine the core registry loads. The code lives in ./lib.
import { fileURLToPath } from 'node:url';
import { definePlugin, PLUGIN_API_VERSION } from '../../core/plugin.ts';
import { compileClasses, unknownClasses, createClassResourceMapper, customClasses, explainClasses, suggestClasses, warmSuggestions } from './lib/styling.js';
import { applyStyles, declarationClass, propertyOfClass } from './lib/styles.js';
export { createRenderer } from './lib/renderer.ts';

const client = { entry: 'panel.js', root: fileURLToPath(new URL('./web/', import.meta.url)) };

/** @satisfies {import('../../core/plugin.ts').StyleEngine} */
const style = {
  id: 'tailwind',
  label: 'Tailwind CSS',
  kind: 'style-engine',
  client,
  compileClasses, unknownClasses, createClassResourceMapper, customClasses, explainClasses, suggestClasses, warmSuggestions,
  applyStyles, declarationClass, propertyOfClass,
};

export const plugin = definePlugin({ id: 'tailwind', apiVersion: PLUGIN_API_VERSION, capabilities: {
  styleEngines: [style],
  editorModules: [{ id: 'tailwind', styleEngine: 'tailwind', ...client }],
} });
export default style;

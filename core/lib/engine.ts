/* Owns: the legacy public style facade and synchronous bundled-default composition. Registry policy lives in style-engines.ts. */
import { plugin } from '../../plugins/tailwind/index.js';
import { registerDefaultPlugin } from './plugin-runtime.ts';

registerDefaultPlugin(plugin);

export type {
  StyleInput, StyleEngineRequirement, StyleEngine, ResolvedStyleEngine,
  ClassExplanation, ClassSuggestion, ClassContext, CustomClasses, ClassResourceMapper, ClassResourceOptions,
} from './style-engines.ts';
export {
  styleEngine, registerStyleEngine, setStyleEngines, resolveStyleEngine,
  compileClasses, unknownClasses, createClassResourceMapper, customClasses, explainClasses, suggestClasses,
  warmSuggestions, applyStyles, declarationClass, propertyOfClass,
} from './style-engines.ts';
export { clientPlugins, clientPluginFile } from './editor-modules.ts';

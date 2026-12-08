/** Declarative, provider-free extension contract. Declaring a plugin does not install it. */
import type { Importer, Exporter } from './lib/plugin-registry.ts';
import type { StyleEngine } from './lib/style-engines.ts';

export type { Importer, Exporter, SourceBytes, ConversionStats, ConvertResult, ImportSummary } from './lib/plugin-registry.ts';
export type { StyleEngine, StyleInput, StyleOptions, ClassExplanation, ClassSuggestion } from './lib/style-engines.ts';
export const PLUGIN_API_VERSION = 1;

/** Trusted Node host directory for an inspector module. A paired module follows its engine's availability. */
export interface EditorModule {
  readonly id: string;
  readonly root: string;
  readonly entry: string;
  readonly styleEngine?: string;
}

export interface PluginCapabilities {
  readonly importers?: readonly Importer[];
  readonly exporters?: readonly Exporter[];
  readonly styleEngines?: readonly StyleEngine[];
  readonly editorModules?: readonly EditorModule[];
}

export interface DivletPlugin {
  readonly id: string;
  readonly apiVersion: typeof PLUGIN_API_VERSION;
  readonly capabilities: PluginCapabilities;
}

export const definePlugin = <const Plugin extends DivletPlugin>(plugin: Plugin): Plugin => plugin;

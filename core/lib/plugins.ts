/* Owns: the legacy public plugin facade and bundled importer composition. Provider-free policy lives in plugin-registry.ts. */
import { plugin } from '../../plugins/pen/index.js';
import { registerDefaultPlugin } from './plugin-runtime.ts';

registerDefaultPlugin(plugin);

export * from '../plugin.ts';
export { registerPlugin } from './plugin-runtime.ts';

export type {
  SourceBytes, ReadSource, ConversionStats, ConvertResult, PageResult, ImportSummary,
  Importer, Exporter, ExportedBytes, ExportFile,
} from './plugin-registry.ts';
export {
  registerExporter, exporterList, exportAs, registerImporter, importerList, pageExtensions,
  importExtensions, importerFor,
} from './plugin-registry.ts';

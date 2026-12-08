/* Owns: Node board module publication, including the legacy style-engine client form. */
import type { EditorModule } from '../plugin.ts';
import { styleEngineList, clientPlugins as legacyModules, clientPluginFile as legacyFile } from './style-engines.ts';

const modules = new Map<string, EditorModule>();
export const editorModuleIds = (): string[] => [...modules.keys(), ...legacyModules().map(item => item.id)];
export const registerEditorModule = (module: EditorModule): void => { modules.set(module.id, module); };
const enabled = (module: EditorModule): boolean => module.styleEngine === undefined || styleEngineList().some(engine => engine.id === module.styleEngine);

export const clientPlugins = (): Array<{ id: string; module: string }> => [
  ...[...modules.values()].filter(enabled).map(({ id, entry }) => ({ id, module: `plugins/${id}/${entry}` })),
  ...legacyModules().filter(({ id }) => !modules.has(id)),
];

/** The route passes only a validated leaf name. A disabled module has no serving authority. */
export function clientPluginFile(id: string, file: string): string | null {
  const module = modules.get(id);
  return module ? (enabled(module) ? module.root + file : null) : legacyFile(id, file);
}

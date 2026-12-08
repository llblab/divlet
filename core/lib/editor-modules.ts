/* Owns: Node board module publication, including the legacy style-engine client form. */
import type { EditorModule, StyleEngine } from '../plugin.ts';
import { styleEngineList, clientPlugins as legacyModules, clientPluginFile as legacyFile } from './style-engines.ts';

interface Registration { module: EditorModule; paired: StyleEngine | undefined }
const modules = new Map<string, Registration>();
export const editorModuleIds = (): string[] => [...modules.keys(), ...legacyModules().map(item => item.id)];
export function registerEditorModule(module: EditorModule): void {
  // Bind to the provider, not its name: a legacy host may replace the engine with another of the same ID.
  modules.set(module.id, { module, paired: styleEngineList().find(engine => engine.id === module.styleEngine) });
}
const enabled = ({ module, paired }: Registration, styles: readonly StyleEngine[]): boolean => module.styleEngine === undefined || (paired !== undefined && styles.includes(paired));

export function clientPlugins(): Array<{ id: string; module: string }> {
  const styles = styleEngineList();
  const declared = [...modules.values()].filter(registration => enabled(registration, styles)).map(({ module: { id, entry } }) => ({ id, module: `plugins/${id}/${entry}` }));
  const declaredIds = new Set(declared.map(({ id }) => id));
  return [...declared, ...legacyModules().filter(({ id }) => !declaredIds.has(id))];
}

/** The route passes only a validated leaf name. A disabled module has no serving authority. */
export function clientPluginFile(id: string, file: string): string | null {
  const registration = modules.get(id);
  return registration && enabled(registration, styleEngineList()) ? registration.module.root + file : legacyFile(id, file);
}

/* Provider-free native model helpers for semantic conversion. Admission and publication still belong to the host. */
export {
  DivletError, HTML_TAGS, SVG_TAGS, ID, LIMITS, SOURCE_LIMITS, PROJECTION_LIMITS,
  fail, json, keys, merge, metadata, object, safeAttribute, string, validStyle,
  validateDocument, validateTokens, validateCss, validateMetadata,
} from './lib/model.ts';
export type { DocumentModel } from './lib/model.ts';
export { PROJECT_SCHEMA, validateSettings, writeProject, expandFrame } from './lib/project.ts';
export type { ProjectSettings } from './lib/project.ts';
export { decodeCss } from './lib/css-literals.ts';

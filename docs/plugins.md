# Writing a Divlet plugin

A plugin is a trusted host module with an ID, a Plugin API version and a set of contributions. It is not a new document model. The same descriptor can provide an importer, an exporter, a style engine and an inspector module in any combination. A project does not load packages or name files to execute.

## Declare and install

Import `definePlugin`, `PLUGIN_API_VERSION` and the types from `@divlet/core/plugin`. This entry has no default-provider or runtime side effects. Keep a plugin's external libraries in its own package manifest; they need not import Divlet or know how Divlet saves a project.

```ts
import { definePlugin, PLUGIN_API_VERSION } from '@divlet/core/plugin';
import { validateSettings, writeProject } from '@divlet/core/plugin/model';

export default definePlugin({
  id: 'named-projects',
  apiVersion: PLUGIN_API_VERSION,
  capabilities: {
    importers: [{
      id: 'project-name', label: 'Project name', extensions: ['.project-name'],
      async claims() { return false; }, // no content sniffing; the extension is enough
      convert(bytes) {
        const name = new TextDecoder().decode(bytes).trim().slice(0, 80);
        return { text: writeProject(validateSettings({ name }), []) };
      },
    }],
    exporters: [{
      id: 'project-name', label: 'Project name', extension: '.project-name', mime: 'text/plain',
      export({ project }) { return { name: 'project', bytes: project.name }; },
    }],
  },
});
```

A Node host imports its trusted plugin and calls `registerPlugin(plugin)` from `@divlet/core/native` **before** opening or attaching boards. The native entry does not load bundled providers. To extend the bundled composition instead, load `@divlet/core` first and register through `@divlet/core/plugins`. The registry is process-wide; declaring a plugin does not install it, and there is no per-project sandbox, package discovery or hot reload. A board already running in another process keeps its own composition and writer authority.

The host checks the integer `apiVersion` before installing any contribution. It refuses incompatible versions (`PLUGIN_API_INCOMPATIBLE`), malformed descriptors (`INVALID_PLUGIN`), duplicate plugin IDs and duplicate provider IDs within a capability kind (`PLUGIN_CONFLICT`). Declared importer extensions are lower-case, exclusive and may not claim `.divlet`, `.html` or `.htm`. IDs may be reused across different capability kinds. Re-registering the same object is a no-op; treat installed descriptors as immutable. Legacy direct-registration APIs retain their existing deduplication and dispatch rules. Content sniffing retains ordered first-claim dispatch; declare `claims()` narrowly. Legacy draft style operations use the first engine; explicit renderer resolution uses its separate exact ID/version contract, not the Plugin API version.

## Implement the capabilities you need

- **Import:** `Importer` receives bounded `Uint8Array` input and a source context. Call an external parser directly, translate its public model into native frames and CSS, and return native project JSON. Use `@divlet/core/plugin/model` for provider-free model helpers. The host independently validates the native document, resources and output plan before exclusively writing a sibling `.divlet`; an existing sibling is reused, not overwritten. The importer may report conversion counts or record bounded loss warnings in project metadata. Reject unsupported cases you cannot preserve rather than writing misleading output. Do not fetch libraries, run source code or write project files in `convert()`.
- **Export:** `Exporter` receives validated native settings and frame documents and returns named UTF-8 text or bytes. The existing `exportAs` JavaScript API dispatches by exporter ID. Adding an exporter does not create a new board action.
- **Styles:** `StyleEngine` can compile generated CSS, lower declarations into classes, map class resources or explain/suggest classes. Ordinary CSS and the native document remain core-owned. Tailwind contributes these operations without implementing an importer or participating in PEN conversion.
- **Inspector:** `EditorModule` declares an ID, a plain `.js` entry and an absolute package asset directory ending in the platform separator. Use the board's `../../lib/plugin-api.js` from the plugin entry to register panels or style readers. Panels return sections and use the provided edit callbacks rather than changing the model in place. A contribution can optionally name a `styleEngine`; the Node host binds it to the registered provider at installation. Replacing that provider with another of the same ID does not inherit its module; a replacement with a legacy `client` descriptor supplies its own. The static board still bundles its provider and client entry explicitly at build time; it does not install arbitrary Node plugins.

There is no general action registry or code-generation pipeline. Use the existing exporter or style compiler when those match the job, and an inspector panel for actions on the selected elements.

## PEN and Peen

In the current source, the bundled PEN importer calls the public `@divlet/peen/core` parser for flat canvases and page-based sources. The remaining interpretation in the legacy projection is tracked in the [PEN import boundary audit](pen-import-boundary.md); parser integration is not a completed Peen-only cutover. Divlet's plugin selects artwork layers as artboards, translates the supported presentation to HTML/SVG/CSS, and keeps compatible components as native instances. The original PEN bytes stay unchanged in the normal path; after import, edit the new `.divlet` like any other project. Older foreign sources occupying a `.divlet` name use the existing safe move-aside path.

Import is not a whole-PEN rendering guarantee. Page grouping is flattened; linked PEN libraries and themed documents are refused rather than resolved or fetched. The importer keeps supported image references under normal Divlet resource policy, not an external asset-fetch protocol. Warnings are available in `project.metadata.importWarnings`; a refused conversion leaves the source in place and the opening board shows its diagnostic. **Import again** creates another sibling and never merges into the edited project.

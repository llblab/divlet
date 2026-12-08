# PEN import: Peen semantics and Divlet conversion

Divlet's importer uses the public `@divlet/peen` 0.3.0 API. Release validation checks the registry archive against the dependency pin. Peen remains independent of Divlet and has no knowledge of the `.divlet` format.

For direct reading, editing or rendering of saved PEN files without conversion, use [Peen](https://github.com/llblab/peen) itself. The [Divlet skill's PEN workflow](../skills/divlet/SKILL.md#choose-the-pen-workflow) links to the optional upstream skill. It is not required for Divlet's importer.

## Ownership

| Peen interprets the source | Divlet's plugin converts the result |
| --- | --- |
| `parseDocument` decodes the wire document and normalizes flat and page-based canvases. `resolveOccurrences` expands components, validates override destinations and provides both authored and effective addresses. | Select each artwork layer as an artboard; assign stable native IDs. Keep instances that fit native component/override semantics, and validate their presentation after native expansion. |
| `resolveOccurrences` supplies effective fields, variable values and normalized flow/sizing. `layoutFor` + `findLayoutNode` return actual layer bounds rather than page extents. | Choose Flexbox and ordinary CSS, retain supported live bindings through custom properties, and use layer bounds for measurable native viewports. Validate and interpret only the opaque `divlet` presentation fields: tags, attributes, class strings, styles, viewport and links. |
| `polygonPath`, `pathViewBox`, `resolveIcon`, `renderGradientPaint` and `renderMeshPaint` supply bounded geometry, glyphs and paint fragments. | Choose native SVG elements, paint order in CSS, Data URL representation, output budget, and how to represent supported border, opacity, text, images and effects. The plugin does not retain a second mesh tessellator, icon lookup or path interpreter. |

Divlet owns target admission and safe filesystem publication. Opening a supported source produces a validated native sibling; an existing sibling is reused, and an unsupported conversion is diagnosed without publishing a replacement. No package or author-provided code runs as a result of reading PEN. Unresolved variable bindings are refused rather than replaced by native defaults; literal text such as `$100` is not a variable binding. Linked libraries and authored theme scopes remain outside the editable conversion profile. Peen's static HTML export is not used as the native model; it can flatten flow into absolute coordinates.

## Release evidence

- `node scripts/source.mjs plugins/pen/tests/peen-boundary.mjs` compares Peen's independent SVG output with Divlet import for the same source. Peen 0.2.1 made a two-color mesh solid and rendered rounded polygons with straight corners. The new comparison requires byte-identical mesh payloads and the same rounded path, not just the absence of warnings. It also checks replacement provenance, opaque extension fields and layer bounds.
- `node scripts/source.mjs plugins/pen/tests/peen-responsive.mjs` compares an imported editable layout in Chromium with Peen's independently computed geometry at two widths. `npm run test:pen-fidelity -- --no-engine plugins/pen/tests/fixtures/native-css.pen` additionally checks native CSS/component lowering without Tailwind.
- The published Peen archive must match the exact dependency integrity in Divlet's lockfile before release. Then validate clean Node and browser installations and all five Divlet release artifacts; local tarballs are not registry proof.

These are witnesses for the admitted conversion profile, not a claim of full Pencil renderer parity or support for arbitrary variants, scripts or external libraries.

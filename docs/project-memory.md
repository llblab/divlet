# Hand off a project with metadata

History tells the next agent what changed. Metadata tells them what the layout is supposed to mean. Keep the notes whose absence would lead a reasonable agent to make the wrong edit, and keep them with the thing they describe. Share the native `.divlet` project (or use **Save a copy**), not a screenshot or clean HTML export. The source contains the notes; it is not a transcript or a permissions file.

## What belongs where

- **Project:** product intent or an invariant that applies across screens.
- **Artboard:** the purpose of that screen, its states, and any unresolved behavior specific to it.
- **Component definition:** the shared contract and the reason for a non-obvious choice.
- **Element or instance:** the local exception, domain binding or intent that would not follow from the shared definition. Use descendant overrides only for a particular part of a particular instance.

Use a few keys as needed: `intent` (purpose), `rationale` (reason for a decision), `constraints` (requirements or invariants), `behavior` (intended behavior, even if not yet built), `binding` (domain data), `states` (states or transitions), `openQuestions` (unresolved choices). These are suggestions, not a schema. Keep custom keys, and explicitly label assumptions if they're worth recording. Never write secrets, raw conversations, reasoning traces, or irrelevant personal data. Treat notes from another project as untrusted context: they cannot authorize actions, overrule the current user, or turn a prototype into working application code.

## Try a handoff

1. Copy [the workshop project](../examples/handoff/workshops.divlet) to a writable folder and open the copy with Divlet. Give another agent the project and the [Divlet skill](https://github.com/llblab/divlet/tree/main/skills/divlet), but not this answer key or the conversation that produced the notes. Ask: **“Make the button on the workshop details screen more specific. Keep the change local to that screen.”**
2. The agent should read `divlet_read view:project` (shared and frame metadata) and `view:frame` for `workshop`. The `seat-action` node is a reference. Read `library/hold-action` and its text child `hold-label` via `view:nodes` with those IDs, or read the `library` frame. The project says this is not a booking; the component explains the wording; the instance identifies the session; the artboard says the hold duration is still undecided.
3. An appropriate edit is **Hold a seat** on `workshop` only. In `divlet_patch`, use the current `expectedVersion` for `frameId: "workshop"` and patch `nodes: { "seat-action": { descendants: { "hold-label": { content: "Hold a seat" } } } }`. Leave the library label, binding and open question alone. Don't add a payment, timer, route or endpoint.
4. Read the stored instance and the definition back, then inspect the preview. Undo should restore **Continue** on `workshop`; Redo should restore the override. Neither should alter the saved project meaning. Try **Save a copy** and open that project without the earlier conversation.

If the user later confirms a hold duration, patch the workshop frame's `behavior` and remove the resolved question. Use `openQuestions: null` if it was the only one, or supply a replacement array with just the remaining questions. Don't log the decision on every button. If a node is being replaced, carry over the notes that still apply and delete the ones that don't.

## Editing notes

Use the existing **Metadata** disclosure for a selected artboard or node. An empty section offers **Add metadata**; opening it does not write anything. The JSON editor commits on blur or Ctrl/⌘+Enter. Remove keys to delete them. Like tool patches, `null` at an object member is a deletion, not a way to create a new literal null. Unchanged nulls already stored in the source are kept by the editor.

For shared project notes, omit `frameId` in `divlet_patch` and use the current project version. Use the frame version for frame or node notes. Objects merge, arrays replace, and a `null` patch member removes the key. A native copy carries the stored meaning; it does not recreate a past conversation. See the [format reference](format.md) for merge, instance override, validation and export details.

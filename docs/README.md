# divlet documentation

Start with the [project README](../README.md) for the product overview and a working local launch.

## User guides

- [Using the board](board.md): Canvas controls, selection, panels, components, project files, imports and independent static output.
- [Connecting an agent](agents.md): Pi and MCP setup, the workflow skill, the seven tools and JavaScript entry points.
- [Hand off a project with metadata](project-memory.md): Preserve intent, constraints and open questions in native projects, with a worked workshop handoff.

## Technical guides

- [Web-native core contract](web-native.md): Accepted target semantics, the saved model/editor state/browser projection split, and importer/style-plugin boundaries; not a claim of complete implementation.
- [Writing plugins](plugins.md): Declare and install multiple capabilities, use an external library, and expose an inspector module.
- [PEN import boundary](pen-import-boundary.md): What Peen interprets, what Divlet converts, and remaining API gaps before the cutover.
- [Architecture](architecture.md): Module ownership, accepted-state commits, persistence, undo/redo, preview trust and the Pi bridge.
- [Browser-hosted MCP](browser-mcp.md): The static board on GitHub Pages as its own MCP provider; the provider, transport, `--connect`, protocol revision, lifecycle, security boundaries, deployment and reuse.
- [Browser runtime direction](browser-runtime.md): Shared browser/Node frame operations, remaining project/session/host boundaries, static/offline demo modes and WebMCP/external-agent routes; not a completed offline runtime.
- [Project format](format.md): First-release specification candidate and current wire-format reference; schemas, defaults, components, supported web content and explicit freeze boundaries. Not yet frozen.
- [Markdown sites](site.md): Configuration, template slots, routes, source ownership, links, live updates and current limits.
- [Testing and validation](testing.md): Test layout, every command (unit, browser suites, PEN fidelity, release, Pi RPC), what each check does and does not prove, and the conventions the suites follow.
- [npm publication](publishing.md): Package and command identity, release gates, OIDC GitHub Actions setup, five-package web-before-core-before-adapters publication order, and verification after publication.

## Contributor context

- [AGENTS.md](../AGENTS.md): Durable engineering rules and task-completion protocol.
- [BACKLOG.md](../BACKLOG.md): Remaining work and external gates.
- [CHANGELOG.md](../CHANGELOG.md): Implemented changes, with unpublished work kept under Unreleased.

## Agent and example references

- [Board workflow skill](../skills/divlet/SKILL.md): How an agent operates the board; not the contributor protocol.
- [Editable examples and landing](../examples/README.md): The canonical onboarding project, owned cache, local regeneration and prepared-output Pages publication.
- [Example documentation site](../examples/handbook/content/index.md): Markdown sources used by `npm run demo:site`, with a [guide](../examples/handbook/content/guide/index.md) and [first-route walkthrough](../examples/handbook/content/guide/start.md).

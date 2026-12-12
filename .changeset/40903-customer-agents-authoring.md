---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
---

feat(spec,lint,metadata-protocol): an admin can create, publish and roll back their own agent, within the customer-agent bounds

Clause-②: yes
Metadata-protocol: added

ADR-0164 D1 opens the `agent` metadata type to authoring. The `agent` row of the metadata type registry now declares `allowRuntimeCreate: true`, so an admin with metadata authoring permission can create a new agent through `PUT /api/v1/meta/agent/NAME`, Studio or the MCP draft door, publish it, and roll it back from its history like other runtime metadata. It stays `allowEnvironmentOverlay: false`, and the customization-package classification now excludes it on the `skill` row's basis (behavioural switch first, ADR-0146 D9): no package's agent overrides a platform agent. To change a platform agent's behaviour, create your own agent under a new name.

A package's agent is refused when it:

- takes a platform agent name (`ask`, `build`, `data_chat`, `metadata_assistant`);
- sets `surface: 'build'` (a package's agent is an `ask` agent);
- sets `access` or `permissions` (a run acts as the person who started it, so these grant nothing);
- names a skill that does not exist, or a `build`-surface skill (a skill with `surface: 'ask'`, `'both'` or no surface is accepted).

The refusals hold at every door, as one rule, `agent-authoring-withdrawn`, now at `error`:

- **`os validate`, `os lint` and `os build`.** A package whose manifest `scope` is `system` or `cloud` is the platform's own and is exempt. The build cannot see skills the platform registers at runtime, so it refuses a `build`-surface skill the stack itself declares but does not refuse a skill name it cannot find.
- **The publish door** (`saveMetaItem`, `publishMetaItem` and `publishPackageDrafts`). Skill existence is judged against every skill the environment holds, registered and stored, plus the skills drafted in the same batch. A host whose registry cannot list skills does not judge skill existence.

`app.defaultAgent` naming an agent outside the platform roster stays a warning (`default-agent-outside-roster`).

New exports from `@objectstack/lint`: `validateAgentDeclarations`, `customerAgentBoundViolations` (also from `@objectstack/lint/runtime`), and the types `AgentSkillCatalog`, `AgentDeclarationOptions` and `CustomerAgentBoundViolation`.

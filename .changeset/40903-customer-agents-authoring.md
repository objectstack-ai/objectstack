---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cloud-connection': minor
---

feat(spec,lint,metadata-protocol,cloud-connection)!: an admin can create, publish and roll back their own agent, within the customer-agent bounds

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered customer-agent-bounds-refused -->

ADR-0164 D1 opens the `agent` metadata type to authoring. The `agent` row of the metadata type registry now declares `allowRuntimeCreate: true`, so an admin with metadata authoring permission can create a new agent through `PUT /api/v1/meta/agent/NAME`, Studio or the MCP draft door, publish it, and roll it back from its history like other runtime metadata. It stays `allowEnvironmentOverlay: false`, and the customization-package classification now excludes it on the `skill` row's basis (behavioural switch first, ADR-0146 D9): no package's agent overrides a platform agent. To change a platform agent's behaviour, create your own agent under a new name.

**BREAKING** accept-set narrowing of the package build and of the local marketplace install. A customer package that declares an agent outside the bounds below built on `main` with a warning (`agent-authoring-withdrawn` warned on every declared agent) and installed through `POST /api/v1/marketplace/install-local`; it is now refused by `os build`, `os validate` and `os lint` with that rule at `error`, and by that install door with `422 VALIDATION_ERROR`. ADR-0164 point 1 rules the refusal in spite of packages that build today. No switch restores the warning. A package installed before keeps loading; its next install or upgrade is judged.

A package's agent is refused when it:

- takes a platform agent name (`ask`, `build`, `data_chat`, `metadata_assistant`);
- sets `surface: 'build'` (a package's agent is an `ask` agent);
- names a skill that does not exist, or a `build`-surface skill (a skill with `surface: 'ask'`, `'both'` or no surface is accepted).

An agent that sets `access` or `permissions` is refused too, by the agent schema rather than by this rule: both keys are retired from the agent in the same release (see the `@objectstack/spec` entry on their retirement), because a run acts as the person who started it, so they grant nothing. The install-local door refuses an agent that carries either key when its package declares a floor of 19.1.0 or later, or declares no `engines.protocol` range, `422 VALIDATION_ERROR` with the retirement's own message.

Migration, FROM → TO, one line each:

- an agent named `ask` / `build` / `data_chat` / `metadata_assistant` → rename it, for example `name: 'case_triage'`, and update whatever names it;
- `surface: 'build'` → remove `surface` (it defaults to `'ask'`) or write `surface: 'ask'`;
- `access: [...]` and `permissions: [...]` → remove both keys, as their retirement prescribes; who may run the agent is decided by the person's own permissions;
- `skills: ['some_build_skill']` → name an `ask`-surface skill, or set that skill's `surface` to `'ask'` or `'both'`.

Where each refusal is made, as one rule, `agent-authoring-withdrawn`, now at `error`:

- **`os validate`, `os lint` and `os build`.** A package whose manifest `scope` is `system` or `cloud` is the platform's own and is exempt. The build cannot see skills the platform registers at runtime, so it refuses a `build`-surface skill the stack itself declares but does not refuse a skill name it cannot find.
- **The publish door** (`saveMetaItem`, `publishMetaItem` and `publishPackageDrafts`). Skill existence is judged against every skill the environment holds, registered and stored, plus the skills drafted in the same batch. A host whose registry cannot list skills does not judge skill existence.
- **The install-local door** (`POST /api/v1/marketplace/install-local`, managed and unmanaged, dry run included). Every agent the install would register is judged before anything is registered or written, whatever the manifest's `scope` (a platform package loads in-process and never arrives at this door): each package body's agents, the agents of each entry of a body's `plugins[]`, and the top-level agents of a multi-package artifact that no package body declares, each under the name it registers under (`name`, else `id`). The answer is `422 VALIDATION_ERROR` with one row per broken bound in `details.refusals` (`rule`, `agent`, `path` — where the agent sits in the posted artifact, e.g. `packages[1].manifest.agents[0].surface` — `message`, `hint`, and `packageId` on a multi-package artifact). Skill existence is judged against the environment's skills (the protocol's listing) plus the skills the install delivers; on an upgrade, a listed skill of the version being replaced does not count. With no listing, or a listing that fails (logged at `warn`), a name the install does not deliver is not judged.

`app.defaultAgent` naming an agent outside the platform roster stays a warning (`default-agent-outside-roster`).

Exports: `validateAiAgentAuthoring` no longer reports declared agents; it carries the `app.defaultAgent` limb only, and the declaration limb moved to the new gating rule `validateAgentDeclarations`. `AiAgentAuthoringSeverity` widens to `'error' | 'warning'`. New exports from `@objectstack/lint`: `validateAgentDeclarations`, `customerAgentBoundViolations` (also from `@objectstack/lint/runtime`, with `AGENT_AUTHORING_WITHDRAWN`), and the types `AgentSkillCatalog`, `AgentDeclarationOptions` and `CustomerAgentBoundViolation`. `@objectstack/cloud-connection` now declares `@objectstack/lint` as a runtime dependency (it was a devDependency).

---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/client': minor
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/lint': minor
'@objectstack/plugin-sharing': patch
---

feat(metadata-protocol)!: the kernel refuses a package-less create; `POST /api/v1/automation` is retired; a flow saved through `/meta` is refused for a `notify` channel no plugin registers

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/permissions/permission-sets.mdx (a clone with no package to land in is refused, and the Console's "New similar" offers the writable packages; skills/** teach no package-less create, `POST /api/v1/automation` or `client.automation.create`)

<!-- adr-0087: registered packageless-create-refused -->

**BREAKING** accept-set narrowing (ADR-0070 D1; ruling 7184753035; Q-g C, ruling 7234518908).

- **A package-less create is refused.** FROM a metadata save naming no package, of an item no package holds and no stored loose row carries, answering `200` and storing a new package-less ("loose") row, TO `422 WRITABLE_PACKAGE_REQUIRED` naming the writable packages, nothing stored. It holds on every door that reaches the kernel save: `PUT /api/v1/meta/{type}/{name}` publish and `?mode=draft`, `os meta register` (non-zero exit, the server's sentence printed), `client.meta.saveItem`, the MCP and AI authoring doors, the automation definition door, and the permission-set clone door (a copy with no package to land in; its sentence names the body's `package`). An `action` is keyed by its object (ADR-0150 D4): a package-less save of an action whose holders all bind other objects is the environment's new item and is refused the same way. In publish mode a package's draft of the name does not hold it, so a publish-mode save of a name only a package's draft carries is refused too.
- **Not reached.** An in-place save, draft save, delete and per-item publish of an existing package-less item; a package-less save of an item a package holds (ADR-0150 D4: for an action, a holder at the body's object), and a draft-mode save of a name a package's draft holds (the draft address binds it into that package, as before); the five named exemptions: the kernel-item overlay, the external-datasource import, the binding-preserving migrations (`os migrate meta --stored`, the flow-credential move), platform registration at boot, and (ruling 7380917604) `os migrate organization-ownership --apply`'s conversions of rows stored before the upgrade (an organization's authored positions and permission sets, a promoted email template), which land loose under a server-stated provenance only the create judgment reads, every other save gate still judging them, and the ceremony's report lists them and names the move door (`POST /api/v1/packages/:id/move-in`). There is no flag or environment switch. Sharing rules, queues and assignment rules are data rows (Q-d A) and are not reached.
- **`POST /api/v1/automation` is retired** with `client.automation.create`, `AutomationApiContracts.createFlow`, `CreateFlowRequestSchema` and `CreateFlowResponseSchema`. The door held no package, so it is retired rather than given one. `PUT /api/v1/automation/{name}` still updates a flow that exists; for a new name it answers `422 WRITABLE_PACKAGE_REQUIRED` naming the metadata door.
- **The clone door lands a kernel source's copy in a named package (widening).** `POST /api/v1/security/permission-sets/{name}/clone` with `package` naming a writable package, for a set a kernel package ships (`member_default`), was refused `409 RESOURCE_CONFLICT` because no such package declares a dependency on the kernel package; it now lands there (a kernel package is in every resolution closure, ADR-0150 D3), and the objects the set grants on are still judged against the target's closure.
- **One notify-channel judge on both flow doors.** A flow written through the metadata save (`PUT /api/v1/meta/flow/{name}`, and every other caller of the runtime publish gate: a runtime package install, the MCP and AI doors) whose `notify` node names a channel no plugin registers was stored and armed (the `/automation` door refused it). The runtime publish gate now refuses it too (rule `flow-notify-channel-unregistered`), once the boot has settled; both doors ask the one predicate `unregisteredNotifyChannels` (`@objectstack/lint`).

## FROM → TO

| FROM | TO |
|:---|:---|
| `PUT /api/v1/meta/view/my_grid` (new name, no package) | `PUT /api/v1/meta/view/my_grid?package=my_pkg` |
| `os meta register view --data v.json` (new item) | `os meta register view --data v.json --package my_pkg` |
| `client.meta.saveItem('view', 'my_grid', body)` (new item) | `client.meta.saveItem('view', 'my_grid', body, { packageId: 'my_pkg' })` |
| `POST /api/v1/automation` / `client.automation.create('f', def)` | `PUT /api/v1/meta/flow/f?package=my_pkg` / `client.meta.saveItem('flow', 'f', def, { packageId: 'my_pkg' })` |

One-line fix: name the package a new item belongs to. A flow triggered on an object another package ships needs a package that declares that package as a dependency. Existing package-less items keep saving in place, and Studio's "move into package" moves them.

---
'@objectstack/cloud-connection': patch
'@objectstack/service-automation': patch
---

fix(cloud-connection)!: a package with a flow the runtime cannot register is no longer installed

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what the install door does with a flow that cannot be registered

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling or stored shape changes: the checks are the ones the automation engine has always registered a flow by. What narrows is which packages the install door takes, and nothing that is installed already is read or rewritten. -->

**BREAKING** A managed `POST /api/v1/marketplace/install-local` refuses a package, and an upgrade to one, that has a flow the automation engine cannot register, with `422 INVALID_METADATA`. Examples are a `script` node whose body has no source, and an `api` flow that names no secret. The message names the flow and the reason, `error.details.refusals` lists every flow at fault with its place in the package, and nothing is installed or written. A dry run answers the same. Until now such a package was installed with `200`, the flow was refused with one line in the log, and running it answered `404`.

- **Still installed:** a flow that only waits for something to be set up (a `config.secretRef` with no value yet, a connector without credentials, a node type or a subflow another package brings), and a flow the package ships switched off.
- **Unchanged:** an unmanaged install and a customization package, which already refuse such a flow as they save it, and a deployment without the automation service.

Whom this reaches: packages whose artifact was made by hand, and packages built on an older release under a rule that has been tightened since.

It also reaches one package that works today: one that ships a broken flow which the customer has replaced in the paired `.custom` package. The replacement runs, but a reinstall of that package, or an upgrade that still carries the broken flow, now answers `422`. The installed version and the replacement go on running; the package's author repairs the flow.

The order of two steps now matters: update a plugin before installing a package whose flow uses a config key only its newer version knows, and upgrade a package that retypes a field before installing one whose flow reads that field by its new type.

FROM a package with a refused flow TO one that installs: repair the flow the message names, build the package on the current release, and publish it again. A version that is installed already goes on running and still loads at a restart, with that one flow unavailable as before: only its install, its reinstall and its upgrade to another broken version are refused.

`AutomationEngine.judgePackagedFlow(name, definition, objectFields?)` is new: what registering a package's flow would answer, with nothing registered.

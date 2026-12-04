// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38174 (ADR-0070 D1, ruling 7184753035 on the App Studio topic; Q-g C,
// ruling 7234518908) — the kernel refuses a package-less create, and the flow
// create door `POST /api/v1/automation` is retired. A runtime HTTP verdict: no
// authored source spells anything that moves, so there is no D2 conversion.
export const entry: SemanticMigration = {
  id: 'packageless-create-refused',
  surface:
    'PUT /api/v1/meta/{type}/{name} (publish and ?mode=draft), `os meta register`, the MCP and AI '
    + 'authoring doors and every other caller of the metadata save, naming no package, for an item no '
    + 'package holds and no stored loose item carries (an action is keyed by its object, so an action '
    + 'whose holders all bind other objects is the environment\'s new item; and in publish mode a '
    + 'package\'s draft of the name does not hold it); and POST /api/v1/automation (`client.automation.create`, '
    + '`AutomationApiContracts.createFlow`, `CreateFlowRequestSchema`, `CreateFlowResponseSchema`). FROM '
    + '`200` storing a new package-less ("loose") row, and `POST /automation` creating a package-less '
    + 'flow, TO `422 WRITABLE_PACKAGE_REQUIRED` naming the writable packages, nothing stored; '
    + '`POST /automation` is unmounted and `PUT /api/v1/automation/{name}` of a new name answers `422 '
    + 'WRITABLE_PACKAGE_REQUIRED` naming the metadata door. The permission-set clone door '
    + '(`POST /api/v1/security/permission-sets/{name}/clone`) with no `package` in its body is a '
    + 'package-less create too, and answers the same `422`; with `package` naming a writable package, a '
    + 'copy of a set a kernel package ships (`member_default`) was refused `409 RESOURCE_CONFLICT` '
    + 'because that package declares no dependency on the kernel package, and now lands there (the '
    + 'objects the set grants on are still judged). Separately, a flow written through the metadata save '
    + '(`PUT /api/v1/meta/flow/{name}`, and every other caller of the runtime publish gate, a runtime '
    + 'package install among them) whose `notify` node names a channel no plugin registers: FROM stored '
    + 'and armed, TO refused at the runtime publish gate (rule `flow-notify-channel-unregistered`) once the '
    + 'boot has settled, as the `/automation` door already refused it',
  replacement:
    'name the package the new item belongs to: `?package=PKG` on the REST door, `--package PKG` on '
    + '`os meta register`, `{ packageId }` on `client.meta.saveItem`, or choose a package in Studio. '
    + 'Create a flow with `PUT /api/v1/meta/flow/{name}?package=PKG` (it registers and arms in the same '
    + 'boot); a flow triggered on an object another package ships needs a package that declares that '
    + 'package as a dependency. Existing package-less items save in place unchanged, and Studio\'s '
    + '"move into package" moves them. A permission-set clone names its landing package with `package` in '
    + 'the request body. A flow naming an unregistered `notify` channel: correct the channel name, or '
    + 'install the plugin that registers it',
  reason:
    'ADR-0070 D1: a runtime create MUST resolve to a writable package, and the kernel write path is the '
    + 'enforcement point of last resort. The save path judged only a NAMED package, so every door that '
    + 'named none scattered new loose items with no container to version, publish, move or delete. '
    + 'Studio now asks for a package before a create and loose items have a move door; this closes the '
    + 'kernel so no new loose item is made. Five writers keep a named exemption: the kernel-item overlay, '
    + 'the external-datasource import, the binding-preserving migrations and platform registration '
    + '(ADR-0084 amendment 2026-11-26-org), and `os migrate organization-ownership --apply`\'s conversions '
    + 'of rows stored before the upgrade (ruling 7380917604), which land loose and are listed in its '
    + 'report with the move door. The automation create door held no package, so it is retired rather '
    + 'than given one (Q-g C). Both flow doors now ask one notify-channel predicate, so a flow the '
    + '`/automation` door refused is no longer stored through `/meta`.',
  acceptanceCriteria:
    'A save naming no package of a new name answers 422 `WRITABLE_PACKAGE_REQUIRED` and stores nothing, '
    + 'on `/meta` publish and draft and on `os meta register` (non-zero exit, the server\'s sentence '
    + 'printed); `POST /api/v1/automation` is not served; `PUT /api/v1/automation/{new}` answers 422. '
    + 'Verify UNAFFECTED: an in-place save, draft save, delete and per-item publish of an existing '
    + 'package-less item; a package-less save of an item a package holds, and a draft-mode save of a '
    + 'name a package\'s draft holds; `os migrate meta --stored`; the '
    + 'external-datasource import; platform registration at boot; `os migrate organization-ownership '
    + '--apply` (its converted rows land loose and its report lists them); `PUT /api/v1/automation/{existing}`. '
    + 'A permission-set clone with no `package` answers 422; with one it lands there, a kernel source '
    + 'included. A flow whose `notify` node names an unregistered channel is refused at the runtime '
    + 'publish gate once the boot has settled.',
};

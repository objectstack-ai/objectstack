// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0146 D3 at the runtime `object_extension` doors (ruling 7652307414, Q2):
// a kernel object takes no extension there, except Users and Organizations in
// the organization customization package. The doors judged an
// extension against the written package's dependency closure, which holds
// every platform object, so any installed app's `.custom` pair could add a
// column to `sys_user` or `sys_session`. An accept-set narrowing of the save,
// publish and restore doors: no schema key moves and no stored row changes
// shape, so no tombstone and no D2 conversion. No relevance question: the
// surface is a deployment's stored rows and doors; a stack's own
// `objectExtensions`, the code door, are not judged.
export const entry: SemanticMigration = {
  id: 'object-extension-kernel-object-refused',
  surface:
    'an `object_extension` item saved, published or restored at runtime (Studio\'s add-field, '
    + '`PUT /api/v1/meta/object_extension/TARGET?package=ID`, the MCP and AI authoring doors) whose `extend` names an '
    + 'object a kernel package owns, a package whose manifest declares scope `system` or `cloud`, e.g. '
    + '`{ extend: \'sys_user\', fields: { nickname__c: { type: \'text\' } } }` saved into an app\'s `.custom` pair.',
  replacement:
    'For `sys_user` and `sys_organization`, save the extension into the organization customization package '
    + '(`com.objectstack.organization-customization`), the one package that may add fields to them. For any other '
    + 'kernel object, keep the data in an object of your own package with a lookup to it, or extend an object an installed app or a business package the platform delivers ships: '
    + 'Tasks and Notes (`sys_task`, `sys_note`) and Workbench declare scope `project` and still take fields from a pair. '
    + 'The door refuses the shape `400 VALIDATION_ERROR` at `extend`, naming the object, its package and its scope. '
    + 'A package shipped as code that lists the extension in its `objectExtensions` is not judged here.',
  reason:
    'The kernel is one suite that ships with the runtime at the runtime\'s version, and an app\'s '
    + 'pair does not customize it (ADR-0146 D3): the ensure door already gives a kernel package no pair. The '
    + 'extension doors asked only whether the target sat inside the writing package\'s dependency closure, and every '
    + 'platform object does, so an administrator or an AI author could add a column to the users or sessions table '
    + 'under an unrelated app, with no signal. Measured before the change on the showcase stack: an extension of '
    + '`sys_user` saved as a draft into `com.example.showcase.custom` answered 200, its publish 200, and the column '
    + 'was created. No first-party app ships such a row. ADR-0087.',
  acceptanceCriteria:
    'Outside a kernel package\'s own pair (below) and the organization customization package, no stored `object_extension` row extends an object whose owning '
    + 'package declares scope `system` or `cloud`; '
    + 'the data it carried lives in an object of the deployment\'s own package with a lookup to the kernel object. '
    + 'A row already stored in the shape is not dropped when the stored rows load: it stays served, the boot names it '
    + 'in one error line (`[metadata_kernel_object_extension]`), and its next save, publish or restore is refused. '
    + 'A row in a kernel package\'s own pair (`KERNEL_ID.custom`, which the 18.3.0 ensure door created) stays '
    + 'served as it is (ADR-0146 D3), so its data is not moved.',
};

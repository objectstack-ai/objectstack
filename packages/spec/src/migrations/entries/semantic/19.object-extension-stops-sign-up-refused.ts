// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [#42788 · ruling 7942120532 on #42783] Refused from the start, no warning
// release. A narrowing of three doors, not of any key: `FieldSchema` and
// `IndexSchema` are unchanged, so no tombstone and no D2 conversion.
export const entry: SemanticMigration = {
  id: 'object-extension-stops-sign-up-refused',
  surface:
    'an `objectExtensions` entry whose target the sign-in library writes (`managedBy: \'better-auth\'`: sys_user, '
    + 'sys_account, sys_session, sys_member and the rest) that adds a `required` field with no default, an empty '
    + 'default or the default current_user; a `storage.notNull` field with no default or the default current_user; a '
    + 'field whose `requiredWhen` is true for a new person and that has no default; a field whose default its own '
    + 'rules refuse; a `unique` field with a fixed default; or a unique index whose fields all hold the same value '
    + 'for every new person. Also one that declares a field of the object itself again and changes more than its '
    + 'display properties, whether or not that stops a sign-up. Judged by `os validate`, `os build` and the package '
    + 'install door (`POST /api/v1/marketplace/install-local`). A server that starts with such a package ignores the '
    + 'setting, or does not load a field that has no column yet, and logs an error on every start. It serves as '
    + 'written what does not stop every sign-up: a field of the object itself declared again in such a way, a field '
    + 'that a `beforeInsert` hook the package registers in code may fill, a `required` or `requiredWhen` whose '
    + 'condition differs from one sign-up to the next, a demand for a value on a field whose default does, and a '
    + '`unique` that cannot be ignored without losing what a hook writes. It logs a warning for each that may still stop sign-ups.',
  replacement:
    'Give the field a default that is not empty and that its own rules accept, or drop the setting and collect the '
    + 'value after sign-up. For a unique key, drop the default or add a field that differs per person, such as '
    + 'email. For a field of the object itself, change its display properties in `fieldPatches`, or add a field of '
    + 'your own under a new name. An app that works today because a `beforeInsert` hook registered in code '
    + '(`onEnable`, a plugin) fills the field is refused too, because no declaration shows that hook: change one '
    + 'line, give the field a default. The hook still overwrites it. A hook the package declares is seen, and a '
    + 'missing or empty value is then a warning. The install door answers `422 VALIDATION_ERROR` with every finding '
    + 'in `details.refusals`.',
  reason:
    'The library writes its own columns only, so such a field is empty, or such a key repeats, on the rows it '
    + 'creates. The app validated, built, installed and booted clean, and then every sign-up and every user an '
    + 'administrator created failed; on sys_member the sign-up answered 200 and the person belonged to no '
    + 'organization. A field declared again replaces the object\'s own field whole, so the library would write its '
    + 'rows against a definition it does not know (ADR-0146 D10). There is no mechanical rewrite: which default is '
    + 'right, or whether the value should be required at all, is the author\'s to say.',
  acceptanceCriteria:
    '`os validate` reports no refusal at `objectExtensions[N].fields.NAME` or `objectExtensions[N].indexes[N]` for an '
    + 'object the sign-in library writes, and two new people can sign up one after the other on a server that runs the '
    + 'app: two, because a repeated unique key lets the first one through.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};

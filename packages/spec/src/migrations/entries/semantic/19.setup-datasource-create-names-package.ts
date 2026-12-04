// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #39398 (ADR-0070 D1; ruling record 7408558495) — the Setup datasource door
// saves through the kernel save, so a create there names a writable package
// like every other create. A runtime HTTP verdict: no authored source spells
// anything that moves, so there is no D2 conversion.
export const entry: SemanticMigration = {
  id: 'setup-datasource-create-names-package',
  surface:
    'POST /api/v1/datasources (the Setup "Datasources" create, and any script that calls it) with no `package` '
    + 'in the request body. FROM `201`, storing a new datasource row bound to no package, written straight into '
    + 'the metadata table, TO `422 WRITABLE_PACKAGE_REQUIRED` naming the writable packages (also on '
    + '`error.details.writablePackages`), nothing stored and the secret sealed for the request removed again. An '
    + 'empty or non-string `package` answers `400 VALIDATION_ERROR`. The door\'s edit (`PATCH '
    + '/api/v1/datasources/{name}`) and credential migration (`POST /api/v1/datasources/{name}/migrate-credential`) '
    + 'are saved through the same kernel save, in the package the row is stored in, so every judge of that save '
    + 'answers them too. Second arm: on an existing datasource whose stored `config` (or `pool`) the schema '
    + 'refuses for a reason other than an inline credential (a key it no longer recognises), an edit that '
    + 'leaves that block as stored, a `label` or `active: false` alone included, moves FROM `200` TO `400 '
    + 'DATASOURCE_ADMIN_ERROR` carrying the kernel\'s sentence, which names the key; nothing is stored',
  replacement:
    'name the package the new datasource belongs to: `"package": "PKG"` in the body of `POST '
    + '/api/v1/datasources`, or choose a package in the Console\'s Setup datasource form, which offers the '
    + 'writable packages when the server refuses a create without one. For the second arm, send the corrected '
    + 'block with the edit: `{ "active": false, "config": { ...the stored config without the key the refusal '
    + 'names } }` saves. An edit of an existing datasource is otherwise saved in place on the body a read '
    + 'serves, its stored credentials carried forward; once the record binds `external.credentialsRef`, the '
    + 'driver\'s inline credential slot is dropped from the row and named on the answer. An object imported '
    + 'from a datasource now '
    + 'lands in the package that datasource is stored in',
  reason:
    'ADR-0070 D1: a runtime create resolves to a writable package, judged at the kernel save. The Setup '
    + 'datasource door wrote its row itself, so it was the one create door that judgment never saw, and every '
    + 'datasource added in Setup became a loose item no package could version, publish, move or delete. The '
    + 'door now writes through the kernel save with no new exemption; the reference to the secret it has just '
    + 'sealed for the write is stated to the save by server code only, and passes when no other stored '
    + 'datasource holds it.',
  acceptanceCriteria:
    '`POST /api/v1/datasources` with no `package` answers 422 `WRITABLE_PACKAGE_REQUIRED` with '
    + '`details.writablePackages`, and no datasource row and no sealed secret remain; with `package` naming a '
    + 'writable package it answers 201 and the row is stored in that package. On a datasource whose stored '
    + '`config` holds a key the schema no longer recognises, `PATCH` with `{ "active": false }` alone answers 400 '
    + '`DATASOURCE_ADMIN_ERROR` naming the key and stores nothing, and the same `PATCH` with the config sent '
    + 'without that key answers 200 and stores both. A credential migration leaves the reference and no inline '
    + 'credential slot in the stored row, after a restart too, and a second run answers `already-bound`. '
    + 'Verify UNAFFECTED: a `label` or `active: false` edit of an existing datasource whose only refused stored '
    + 'content is an inline credential (the credential is kept), testing and deleting an existing package-less '
    + 'datasource; an object import from a package-less datasource, which still lands loose.',
};

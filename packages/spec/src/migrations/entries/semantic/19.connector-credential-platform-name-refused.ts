// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A credential reference that is the name of a platform setting is refused at
// error as `connector-credential-platform-name` in a connector and as
// `flow-secret-platform-name` in an api flow (@objectstack/lint), and the
// automation service reads no such name from the environment. Not converted: the
// new name is the author's choice, and the deployment has to set the value under
// it.
export const entry: SemanticMigration = {
  id: 'connector-credential-platform-name-refused',
  surface:
    'connectors[].auth.credentialRef and auth.vendorPublicKeyRef, and an api flow\'s start-node config.secretRef, that '
    + 'name a setting of the platform: any name that starts with OS_ or OBJECTSTACK_, or AUTH_SECRET, '
    + 'BETTER_AUTH_SECRET, DATABASE_URL, PGPASSWORD, TURSO_AUTH_TOKEN or TURSO_DATABASE_URL, in any case',
  replacement:
    'Give the credential a name of its own, for example BILLING_API_TOKEN in place of OS_BILLING_TOKEN, and set its '
    + 'value under the new name where the app runs: rename the environment variable, or set it under Setup → Integrations '
    + '& Developer → Connector Credentials or in the host\'s credential resolver.',
  reason:
    'A reference in metadata names a credential of the app, never a setting of the platform. The automation service reads '
    + 'no such name from the environment, so a connector that names one is degraded with a reason that says so, and a post '
    + 'to such an api flow is refused as unavailable. A value stored for the reference, or answered by the host\'s '
    + 'credential resolver, is used as before. The name is refused where it is written, at error as '
    + '`connector-credential-platform-name` on a connector and `flow-secret-platform-name` on an api flow (422 '
    + 'INVALID_METADATA at the save and publish doors); a save or publish that replaces a live item reports the names it '
    + 'already holds as warnings, so its other keys stay editable. '
    + '`os validate` / `os build` / `os lint` have no live item to compare with, so they refuse every such name.',
  acceptanceCriteria:
    'os validate reports no `connector-credential-platform-name` and no `flow-secret-platform-name` finding. Once its '
    + 'value is set, each renamed connector is ready on GET /api/v1/automation/connectors, and a signed post to each '
    + 'renamed flow is accepted.',
  relevantWhen: { kind: 'stack-declares', keys: ['connectors', 'flows'] },
};

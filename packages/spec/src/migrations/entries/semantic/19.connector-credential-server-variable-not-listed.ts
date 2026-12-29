// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A connector reads only the server variables the operator lists in
// `OS_CONNECTOR_ENV_CREDENTIALS`. Not converted: the metadata does not change,
// and which variables a connector may read is the operator's decision, made on
// the server.
export const entry: SemanticMigration = {
  id: 'connector-credential-server-variable-not-listed',
  surface:
    'connectors[].auth.credentialRef and auth.vendorPublicKeyRef whose value the deployment supplies as a server '
    + 'environment variable of the same name',
  replacement:
    'List each such name on the server, for example OS_CONNECTOR_ENV_CREDENTIALS=BILLING_API_TOKEN,CRM_API_KEY, or set '
    + 'the value under Setup → Integrations & Developer → Connector Credentials. A name that can be listed has ASCII letters, '
    + 'digits, `_`, `-` and `.`, and starts with a letter or `_`; rename a variable with another name, and the reference.',
  reason:
    'A connector reads only the server variables the operator lists, by exact name. The list is empty until the operator '
    + 'writes it, on every server and in every tenancy posture, and a name that is not listed behaves as an unset '
    + 'variable: a value stored for it is used, and with none the connector is degraded with a reason that names the '
    + 'setting. `os doctor` and the server log name each connector, its variable and the line to write.',
  acceptanceCriteria:
    'os doctor reports no `Connector credentials` finding, and each connector that takes its credential from a server '
    + 'variable is ready on GET /api/v1/automation/connectors.',
  relevantWhen: { kind: 'stack-declares', keys: ['connectors'] },
};

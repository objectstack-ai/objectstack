// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Connector credential names (`validate-connector-credential-names.ts`) ──

export const CONNECTOR_CREDENTIAL_PLATFORM_NAME_EXPLANATION: RuleExplanation = {
  rule: 'connector-credential-platform-name',
  covers: 'which credential names are the platform\'s',
  paragraphs: [
    'A reference in metadata names a credential of the app, never a setting of the platform. The platform keeps ' +
      'every name that starts with `OS_` or `OBJECTSTACK_`, and six names without a prefix: `AUTH_SECRET`, ' +
      '`BETTER_AUTH_SECRET`, `DATABASE_URL`, `PGPASSWORD`, `TURSO_AUTH_TOKEN` and `TURSO_DATABASE_URL`. Case does not matter. ' +
      'The rule judges a connector\'s `auth.credentialRef` and `auth.vendorPublicKeyRef`.',
    'The automation service never reads such a name from the environment, so a connector that names one is degraded, ' +
      'whether or not a variable of that name is set. Give the credential a name of its own, such as ' +
      '`BILLING_API_TOKEN`, and set its value under that name: as an environment variable the operator lists, under Setup → ' +
      'Integrations & Developer → Connector Credentials, or in the host\'s credential resolver.',
    'Always an error on the command line. The save and publish doors refuse a new name, and report one the live ' +
      'connector already holds as a warning, so its other keys can still be edited.',
  ],
};

export const FLOW_SECRET_PLATFORM_NAME_EXPLANATION: RuleExplanation = {
  rule: 'flow-secret-platform-name',
  covers: 'which hook secret names are the platform\'s',
  paragraphs: [
    'An `api` flow\'s `config.secretRef` names a secret of the app, never a setting of the platform. The platform keeps ' +
      'every name that starts with `OS_` or `OBJECTSTACK_`, and six names without a prefix: `AUTH_SECRET`, ' +
      '`BETTER_AUTH_SECRET`, `DATABASE_URL`, `PGPASSWORD`, `TURSO_AUTH_TOKEN` and `TURSO_DATABASE_URL`. Case does not matter. ' +
      'A name that starts with `OS_` is refused by the key\'s own schema, before this rule.',
    'The automation service never reads such a name from the environment, so every post to the flow is refused as ' +
      'unavailable. Give the secret a name of its own, such as `SRM_HEARTBEAT_SECRET`, and set its value under that ' +
      'name where the app runs: as an environment variable, or in the host\'s own credential resolver, which is asked ' +
      'for any name.',
    'Always an error on the command line. The save and publish doors refuse a new name, and report one the live ' +
      'flow already holds as a warning, so its other keys can still be edited.',
  ],
};

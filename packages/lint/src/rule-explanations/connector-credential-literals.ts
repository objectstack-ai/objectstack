// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Connector credential literals (`lint-connector-credential-literals.ts`) ──

export const CONNECTOR_CREDENTIAL_LITERAL_EXPLANATION: RuleExplanation = {
  rule: 'connector-credential-literal',
  covers: 'which connector maps are judged, and where a credential goes',
  paragraphs: [
    // The four maps are held to the rule and to the connector redactor by the rule's test.
    'A declarative connector entry carries four maps a provider sends upstream as written: ' +
      '`providerConfig.headers`, `providerConfig.defaultHeaders` (the `rest` provider), ' +
      '`providerConfig.transport.headers` (an `mcp` http transport) and `providerConfig.transport.env` ' +
      '(an `mcp` stdio transport). The metadata read path withholds each of them whole, because one ' +
      'entry of a map cannot be told from another, but withholding answers the read only: a literal ' +
      'credential in one of them is still stored in metadata, carried by every build artifact and ' +
      'source checkout of the stack, and rotated only by editing metadata.',
    'The supported home for an outbound credential is the connector\'s own `auth`, whose ' +
      '`credentialRef` names a secrets-layer reference resolved when the instance materializes (a ' +
      'server environment variable the operator lists, or a stored connector credential) and never stored in metadata (ADR-0097 §3). The `rest` ' +
      'provider and an `mcp` http transport send the resolved credential themselves, so a header ' +
      'literal moves by shape: an `Authorization` bearer value to `auth: { type: \'bearer\', credentialRef }`, ' +
      'a key header to `{ type: \'api-key\', headerName, credentialRef }`, a Basic pair to ' +
      '`{ type: \'basic\', username, credentialRef }`.',
    'A stdio MCP server takes the same `auth`, and `providerConfig.transport.credentialEnv` names the ' +
      'environment variable the `mcp` provider hands the resolved credential to the server in, so an env ' +
      'literal moves to `auth: { type: \'bearer\', credentialRef }` plus `credentialEnv: \'VARIABLE_NAME\'`, ' +
      'and the env entry is dropped. Without `credentialEnv` a stdio transport does not apply `auth` at ' +
      'all, so the env finding names both keys. The connector guide is content/docs/automation/connectors.mdx.',
    // Both route findings are held to the rule by its test.
    'Two more findings sit on that route. A stdio `mcp` entry that declares a `bearer`, `api-key` or `basic` ' +
      '`auth` and no `credentialEnv` is reported at `auth`: the reference is still resolved, and a missing one ' +
      'still degrades the instance, but the provider hands the credential to a stdio server only in the variable ' +
      '`credentialEnv` names, so without it the credential reaches nothing and nothing else says so. Add the key, ' +
      'or drop `auth` when the server takes no credential. And `credentialEnv` holds a variable name that is ' +
      'served on every metadata read, so a value there that reads as a credential (it opens with an auth scheme, ' +
      'or carries a run of 16 or more letters and digits that switches between the two at least four times, as a ' +
      'generated token does) is reported at that key. A conventional name such as `REPO_MCP_TOKEN` never draws.',
    'Always a warning, and nothing is refused: the predicate is a heuristic (a value under a name ' +
      'that reads as a credential, or a value that opens with an auth scheme), so a key named ' +
      '`token` can hold something that is not a secret, and a false positive costs a line of ' +
      'reading, never a blocked save. A `{variable}` template is not a literal and draws nothing. ' +
      'The finding names where the value sits and never the value itself, because it travels into ' +
      'CI logs, the runtime gate\'s server log line and the save response.',
  ],
};

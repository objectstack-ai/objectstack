// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Flow credential literals (`lint-flow-credential-literals.ts`) ──────────

export const FLOW_CREDENTIAL_LITERAL_EXPLANATION: RuleExplanation = {
  rule: 'flow-credential-literal',
  covers: 'which positions are judged, and where a credential goes',
  paragraphs: [
    // The positions and the region kinds are held to the rule by its test, each fired.
    'A flow definition is served, as authored, to every member who can read flows, and three ' +
      'positions in it are open on that read path: an `http` node\'s `config.headers` entries, the ' +
      'query parameters of an `http` node\'s `config.url`, and a node\'s `connectorConfig.input`, ' +
      'walked to every depth (an array element is judged under its parent\'s key). The read ' +
      'projection that withholds the spec\'s DECLARED credential slots cannot withhold a value here ' +
      'without also breaking the round trip of every ordinary value, so a literal credential in one ' +
      'of them is readable by all of those members. Every node is judged, including one nested in a ' +
      '`try_catch`, `loop` or `parallel` region, because the read path serves it the same way.',
    'The supported home for an outbound credential is a declarative connector, whose ' +
      '`auth.credentialRef` names a secrets-layer reference resolved at boot (a server environment ' +
      'variable the operator lists, or a stored connector credential) and never stored in metadata (ADR-0097 §3), called from a ' +
      '`connector_action` node. The fix line routes by shape, to a variant the connector auth schema ' +
      'really has: a header credential to `bearer` or a header `api-key`, a query-string key to ' +
      '`api-key` with `paramName`. The schema\'s other kinds also take their secret only as a ' +
      '`credentialRef`, but none is a home a literal moves into by shape: `oauth2` (grant ' +
      '`authorization_code` or `client_credentials`) and `app-credential` (vendor `feishu`, ' +
      '`dingtalk` or `wecom`) carry a grant whose token the server obtains per dispatch through the ' +
      'built-in `rest`, `openapi` and `mcp` providers (an `authorization_code` instance once an ' +
      'administrator connects it); on a provider that does not ask the credential handle such an ' +
      'instance is held degraded and calls no upstream; `signed` signs each ' +
      'request with its key. A credential in `connectorConfig.input` is dropped instead, ' +
      'because the connector authenticates through its own `auth`. No variant carries a secret in a ' +
      'url path, so a url path is not judged and no fix line promises one.',
    // [#22161] What the fix line stopped saying. The variants are held to the
    // spec's connector auth schema by the rule's test.
    'The `connectors:` entry also names a `provider` (\'rest\' for a plain HTTP API). A Basic pair is ' +
      '`auth: { type: \'basic\', username, credentialRef }`, and `username` is no secret. The connector guide ' +
      'is content/docs/automation/connectors.mdx.',
    'Always a warning, and nothing is refused: the predicate is a heuristic (a value under a name ' +
      'that reads as a credential, or a value that opens with an auth scheme), so a key named ' +
      '`token` can hold something that is not a secret, and a false positive costs a line of ' +
      'reading, never a blocked save. A `{variable}` template is not a literal and draws nothing. ' +
      'The finding names where the value sits and never the value itself, because it travels into ' +
      'CI logs, the runtime gate\'s server log line and the save response.',
  ],
};

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a stack declaring `server.trustProxy: true`,
// refused within protocol 19 (accept-set narrowing; `StackServerConfigSchema`'s
// `trustProxy` is now `false` or the trusted-network form, and the runtime's
// `readTrustProxy` refuses `true` at boot). No conversion: the addresses of a
// deployment's reverse proxies are the operator's to state, and no range written
// on their behalf could be right, so the entry is a refusal with guidance. No
// `relevantWhen`: the surface is also host code (the value a host hands
// `AuthPlugin` or the dispatcher), which no question over the stack can judge.
export const entry: SemanticMigration = {
  id: 'trust-proxy-true-refused',
  surface:
    '`server.trustProxy: true` in a stack definition\'s `server` block, and the same value handed by a host as '
    + 'the `trustProxy` option of `AuthPlugin` or the `rateLimit.trustProxy` option of `createDispatcherPlugin` or '
    + '`createHonoApp`',
  replacement:
    'The trusted-network form, naming the reverse proxies this deployment runs: '
    + "`server: { trustProxy: { networks: ['10.20.0.0/28', '2001:db8::10'] } }` with the proxies' own addresses or "
    + "CIDR ranges, each `/8` or narrower for IPv4 and `/7` or narrower for IPv6 (add `header: 'x-real-ip'` when "
    + 'they set that header instead of X-Forwarded-For). A deployment '
    + 'with no reverse proxy in front of it deletes the key: callers are then identified by the connection\'s own '
    + 'peer address.',
  reason:
    '`server.trustProxy` names the trusted proxy networks, and the bare `true` named none. The schema now refuses '
    + 'it at `os validate` and `defineStack`, and the runtime refuses it at boot wherever it is handed over, so a '
    + 'stack or host that still declares it does not start. There is no mechanical rewrite: which addresses the '
    + 'proxies have is known only to the operator, and a range written on their behalf would either trust a client '
    + 'as a proxy or miss a proxy. `false`, and leaving the key out, are unchanged.',
  acceptanceCriteria:
    'No stack and no host composition declares `trustProxy: true`; `os validate` passes and the server boots. '
    + 'Behind the reverse proxy, the IP allow-list, `last_login_ip` and the rate limiter see each caller\'s own '
    + 'address (an admin can read it back from the client-address read of the auth settings), not the proxy\'s.',
};

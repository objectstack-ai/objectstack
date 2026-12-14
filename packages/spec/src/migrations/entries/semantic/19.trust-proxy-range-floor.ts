// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a trusted-network form naming a range wider than
// the trusted-range floor, refused within protocol 19 (accept-set narrowing:
// `@objectstack/spec@19.0.0`'s `server.trustProxy.networks` took any prefix
// length, 1–32 for IPv4 and 1–128 for IPv6; an entry is now `/8` or narrower for
// IPv4 and `/7` or narrower for IPv6, and the runtime's `readTrustProxy` refuses
// a wider one at boot). No conversion: which narrower ranges the deployment's
// proxies sit in is the operator's to state, so the entry is a refusal with
// guidance. No `relevantWhen`: the surface is also host code (the networks a
// host hands `AuthPlugin` or the dispatcher), which no question over the stack
// can judge.
export const entry: SemanticMigration = {
  id: 'trust-proxy-range-floor',
  surface:
    'each entry of `server.trustProxy.networks` in a stack definition\'s `server` block, and of the same '
    + 'trusted-network form handed by a host as the `trustProxy` option of `AuthPlugin` or the '
    + '`rateLimit.trustProxy` option of `createDispatcherPlugin` or `createHonoApp`',
  replacement:
    'List the reverse proxies\' own addresses, or the ranges they actually sit in, each `/8` or narrower for '
    + "IPv4 and `/7` or narrower for IPv6: for example `networks: ['10.20.0.0/28', '2001:db8::10']` in place of "
    + "`networks: ['0.0.0.0/1', '128.0.0.0/1']`. An IPv4-mapped IPv6 range (`::ffff:10.0.0.0/8`) takes the "
    + 'IPv4 rule. A bare address, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10` and '
    + '`::1` are accepted.',
  reason:
    'In 19.0.0 the trusted-network form accepted a range of any prefix length. A range wider than `/8` (IPv4) or '
    + '`/7` (IPv6) is now refused, by `os validate` and `defineStack` at the entry and by the runtime at boot '
    + 'wherever the form is handed over, so a stack or host that still names one does not start. There is no '
    + 'mechanical rewrite: which narrower ranges hold the proxies is known only to the operator.',
  acceptanceCriteria:
    'No entry of any `trustProxy.networks` list, in a stack or a host composition, is wider than `/8` (IPv4) or '
    + '`/7` (IPv6); `os validate` passes and the server boots. Behind the reverse proxy, the IP allow-list, '
    + '`last_login_ip` and the rate limiter see each caller\'s own address (an admin can read it back from the '
    + 'client-address read of the auth settings), not the proxy\'s.',
};

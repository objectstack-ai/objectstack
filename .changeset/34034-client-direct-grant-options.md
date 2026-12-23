---
'@objectstack/client': patch
---

fix(client)!: `shares.grant` takes only what the direct-grant door accepts: no `sourceId`, and `source` is `'manual'`

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the options of one SDK method changed type; no spec key, metadata or stored row is touched, and the compiler reports the break at the caller -->

A share granted through `POST /api/v1/data/:object/:id/shares` is always a manual share. The server refuses any other `source`, and any `sourceId`, with 400 `VALIDATION_FAILED`, but the `shares.grant` options still declared `source?: string` and `sourceId?: string`. The options now declare `source?: 'manual'` and no `sourceId`.

**BREAKING**, at compile time only. **Who moves:** TypeScript code that passes `sourceId` in the options literal of `client.shares.grant`, or a `source` whose type is wider than `'manual'` (a plain `string` variable included). Such code no longer compiles. Remove `sourceId`, and remove `source` or write it as `'manual'`. To share by rule, use `client.shares.rules.save`.

Nothing changes at runtime. The SDK sends the options as it receives them, so a plain JavaScript or cast caller that still sends either field gets the server's 400 `VALIDATION_FAILED`, as before.

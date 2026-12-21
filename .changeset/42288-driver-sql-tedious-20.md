---
'@objectstack/driver-sql': patch
---

fix(driver-sql): SQL Server hosts can install tedious 20.4.1 or later, the release that fixes GHSA-2mw9-3rwf-qwcg

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/driver-sql` declares `tedious`, the SQL Server client, as an optional peer dependency. That range was `^18.0.0`, so a host that wanted the fix for GHSA-2mw9-3rwf-qwcg, which ships only in tedious 20.4.1, was told its install did not match the peer range. The range is now `^18.0.0 || ^20.4.1`.

If you connect to SQL Server, upgrade with `pnpm add tedious@^20.4.1` (or the npm / yarn equivalent). tedious 20 needs Node.js 22 or later, which this package already requires. The way the driver talks to SQL Server does not change: knex's `mssql` client uses the same tedious connection, request and type API on 20 as on 18.

A host that stays on tedious 18 keeps installing and working exactly as before, but it keeps the advisory. Hosts that do not use SQL Server are not affected: `tedious` stays optional and is never installed for you.

---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
---

fix(deps): installs of `@objectstack/core` and `@objectstack/driver-sql` no longer resolve the undici 7.x and mysql2 versions Snyk reports as high and critical

Clause-②: no
Metadata-protocol: none

Who sees it: a team that installs `@objectstack/core`, or pairs `@objectstack/driver-sql` with MySQL, and scans the installed tree (Snyk, OSV-Scanner, `npm audit`).

- **`@objectstack/core`** declares `undici` `^7.30.2` (was `^7.30.1`). 7.30.2 fixes five high advisories (SNYK-JS-UNDICI-22291127, -22392401, -22370261, -22290988, -22291066).
- **`@objectstack/driver-sql`** declares its optional `mysql2` peer as `^3.25.0` (was `^3.0.0`). 3.25.0 fixes the critical GHSA-f763-mv98-7rv9. A project that already has an older mysql2 3.x gets a peer warning on install; upgrade it with `pnpm add mysql2@^3.25.0` (or the npm/yarn equivalent).
- No API or behaviour changes. The repository's own lockfile also moves vite to 8.4.1 and every parse5 copy to 8.1.1; neither ships in a published package's dependencies.

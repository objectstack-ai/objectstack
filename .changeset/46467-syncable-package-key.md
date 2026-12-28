---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
---

feat(spec): a package manifest can declare `syncable: true`

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #46485

`syncable` is a new optional manifest key (ADR-0171). A package that declares it holds plain data only, is stored in the environment and edited in Studio, and is kept in step with its source files by two commands, `os pull` and `os push`, which come in the next changes. Until then a server stores and serves the key and does nothing else with it.

- `POST /api/v1/packages` takes the key when it creates a package, and `PATCH /api/v1/packages/:id` takes it, as `true` or `false`, on a package that already exists.
- Such a package is not built as code. `defineStack`, `os validate` and `os build` refuse a stack, or an entry of its `packages`, whose manifest declares `syncable: true`.
- A package export leaves the key out and says so in `leftOut`, and an unmanaged install does not copy it.

Absent and `false` mean the same, and nothing changes for a package that does not declare the key. Nothing to migrate.

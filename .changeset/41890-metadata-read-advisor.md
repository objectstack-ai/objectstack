---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

feat(metadata-protocol): a host's read advisor puts its advisories in a served item's `_diagnostics.warnings`

Clause-②: yes
Metadata-protocol: none

A runtime plugin can now add warnings to what Studio shows on an item's edit page. `@objectstack/spec/contracts` adds `IMetadataReadAdvisor`, registered in the services registry under `METADATA_READ_ADVISOR_SERVICE` (`'metadata-read-advisor'`): it lists the singular metadata types it advises on and answers `{ path, message, code? }` entries for one served item.

Three served reads ask it, for a listed type only, and fold its answer into `_diagnostics.warnings`: the by-name read (`GET /meta/:type/:name`), its draft read (`?state=draft`, judged on the draft body) and the layered read (`/meta/:type/:name/layers`, judged on `effective`). The advisor gets an isolated, frozen copy of the body with its read decorations removed (it cannot change what the read serves), the item's package, and the read's user-text locales where the read has them: today only the draft read carries them over REST, so the active and layered reads are answered in the advisor's default language.

The by-name read asks it whoever calls it: the in-process readers of that read ask it too (the MCP `get_metadata_item` tool, a seed publish's object lookups, the publish-time build probes). None of their answers changes.

- Warnings only: `valid` and `errors` are never changed, and no save, publish or MCP draft-door verdict reads an advisory.
- An entry whose path and message a served warning already carries is not repeated.
- Fail-open: a throw (a `types` getter's included), a malformed answer, or no answer within 1.5 s serves the read as before, logged once per type, and that advisor is not asked about that type again for 30 s.
- The list read and the execution face never ask it.
- The advisor is looked up on every read, so one registered after boot is asked.
- The served entry carries `path` and `message`. An advisory's `code` is not served yet, because `_diagnostics.warnings[]` has no `code` field.

Nothing an author can write changes, and a server with no advisor registered serves exactly what it served before.

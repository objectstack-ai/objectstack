---
'@objectstack/spec': minor
---

feat(spec)!: a lookup filter whose `field` is blank is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/rules/field-types.md` and `skills/objectstack-ui/rules/actions.md` teach `lookupFilters` with a named `field` in every entry, which stays valid

<!-- adr-0087: registered lookup-filter-empty-field-refused -->

**BREAKING** accept-set narrowing of one value. A `lookupFilters` entry whose `field` is empty or only whitespace is refused, on a field (`objects[].fields.NAME.lookupFilters[]`, object extensions included) and on an action parameter (`actions[].params[].lookupFilters[]`). No switch restores the old behaviour.

- **Why.** The record picker sends the entry's `field` as the filtered column. A blank name is no column, so the query answered `400 INVALID_FIELD` and the picker was dead for every user, after a save that answered 200 and an `os validate` that passed.
- **Where it is refused.** `defineStack`, `os validate`, `os build`, and the metadata save and publish (`422 INVALID_METADATA`), at `fields.NAME.lookupFilters.INDEX.field` or `actions.INDEX.params.INDEX.lookupFilters.INDEX.field`. A `field` that is written but unknown is judged as before (`object-field-ref-unknown`).
- **A stored object stays.** An object or object extension stored in an environment with such an entry still registers at boot, keeps every field and its records, and is served as stored with the entry named in its diagnostics. Its next save or publish is refused until the entry is fixed.
- **A built artifact is refused at load.** A server does not start on an `objectstack.json` built before this release that carries such an entry. Run `os validate` with the new CLI before upgrading the host, fix the source and build again.

FROM → TO: `lookupFilters: [{ field: '', operator: 'eq', value: true }]` → `lookupFilters: [{ field: 'is_active', operator: 'eq', value: true }]`, or delete the entry when no filter was meant. `os migrate meta --from 19.0` lists the entry `lookup-filter-empty-field-refused`.

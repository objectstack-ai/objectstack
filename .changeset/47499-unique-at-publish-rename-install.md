---
'@objectstack/metadata-protocol': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
---

A new unique rule that the stored records already break is now also refused when a draft is published, for a renamed field and for a field with a constant default; an install names the unique rules it could not put in force.

Clause-②: no (narrowing)
Metadata-protocol: none

BREAKING for writes that used to be accepted. Each of these now answers `409 DESTRUCTIVE_CHANGE` with a `unique_over_duplicates` finding that gives counts and no value, and `force` does not lift it:

- **publishing a draft** whose new `unique` the records repeat by then. Before, the draft went live and the rule was not enforced. The draft stays a draft. Publishing a package checks all its drafts before it writes: one such draft fails the publish, none of the others is published, and the answer names the draft. A draft that makes nothing unique is published as before;
- **a new unique field with a constant `defaultValue`** when two records would share the key: two records of one organization, or any two under `'global'` or on an object without an organization column. The database writes that one value into all of them;
- **a field renamed with `renamedFrom` and made unique in the same save** when the old column repeats values. A rename that keeps a unique rule it already had is saved as before.

To go through: change or delete the repeated records first, or take the unique rule out of the save or the draft. For the constant default, save the field without `unique`, give the records different values, then make it unique.

An install, an upgrade, an unmanaged copy and the install of a customization package succeed as before. Each now names every unique rule the records keep out of force: a `unique-rule-not-in-force` warning in the answer's `advisories`, a line in the server log, and a line from `os package install`.

`SqlDriver` has a new method, `upcomingUniqueConflicts`, which reads whether stored rows will break a unique rule over a column that is still to come. `@objectstack/metadata-protocol` exports `uniqueRulesNotInForce`.

<!-- adr-0087: not-required (no-migration-prescription) No metadata spelling changes: the same `unique` declaration stays valid, and whether a write is refused depends on the rows of that one database, which no rewrite of the source can answer. -->

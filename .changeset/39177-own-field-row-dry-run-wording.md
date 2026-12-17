---
'@objectstack/spec': patch
'@objectstack/core': patch
---

Clause-②: no
Metadata-protocol: none

The protocol-19 upgrade note for View All and Modify All (`os migrate meta --from 18`) reads right on a dry run: it says the command names each own field row beside a Modify All bit it adds, or would add, `viewAllFields: true` beside, since without `--write` nothing is written, and it says the conversion replays only in a `--from 18` run of `os migrate meta` instead of "only there". The doc comments on `viewAllFields` and on `viewAllFieldsReadVote` no longer say a migrated set keeps every read the bits voted: a field the set's own `readable: false` row hides beside its Modify All stays hidden. Nothing a metadata author writes, and no answer, changes.

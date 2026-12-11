---
'@objectstack/plugin-auth': patch
---

fix(auth): a forced reset ends every way back in before it ends sessions, without a row cap

Clause-②: no
Metadata-protocol: none

The revocation shared by the administrator's forced reset, `os user set-password` and the boot-time retirement of a development-seed credential now reads every API key and every linked sign-in of the account whole, a page at a time, as it already read sessions; no number of rows leaves any of them standing. It ends the ways back in (API keys, linked sign-ins, authorized apps) before it ends sessions, then reads the ways in again, and settles only on a read of them, taken after the last read of the sessions, that ends nothing. A revocation that does not settle reports itself incomplete, as a refused write does; so does a row it ended that a later read still answers live, counted once. A refusal that a later pass lands is not counted.

Every reset, the self-service doors included, now ends each OAuth and device grant store of the account from one snapshot of the account's rows in it: the store is counted once, the account's ids are taken once, a page at a time in id order, up to that count, and those ids are deleted by id a bounded chunk at a time. Then the store is read once more: a row that read still answers (kept, or added while the reset ran) is a failure, and the reset reports its grants not ended. No number of rows in a store decides the outcome: a store of any size ends whole unless a row is refused or added while the reset runs, and the reads and deletes are bounded by the snapshot, never by what the store adds meanwhile. A delete that fails does not stop the chunks after it, and a store that fails no longer stops the stores after it. A row a delete hook refuses keeps the chunk it is in: that chunk's rows are kept, the other chunks stay deleted, and the store reports not ended. A store that cannot count its rows and delete them by id is never walked: holding a row of the account, it fails to end.

The outcome's shape is unchanged. Its counts still count rows ended. `failed` now also counts, once each, the API keys, linked sign-ins and sessions the revocation ended that a later read still answered live; the grant stores still count as one failure together when any of them fails, a row read after its store's deletes included.

---
'@objectstack/plugin-auth': patch
---

fix(auth): a forced reset ends every way back in before it ends sessions, without a row cap

Clause-②: no
Metadata-protocol: none

The revocation shared by the administrator's forced reset, `os user set-password` and the boot-time retirement of a development-seed credential now reads every API key and every linked sign-in of the account whole, a page at a time, as it already read sessions; no number of rows leaves any of them standing. It ends the ways back in (API keys, linked sign-ins, authorized apps) before it ends sessions, then reads the ways in again, and settles only on a read of them, taken after the last read of the sessions, that ends nothing. A revocation that does not settle reports itself incomplete, as a refused write does; so does a row it ended that a later read still answers live, counted once. A refusal that a later pass lands is not counted.

Every reset, the self-service doors included, now ends each OAuth and device grant store of the account with one delete of the account's rows as a set, by the account's column, then one read of the store: a row that read still answers (kept, or added while the reset ran) is a failure, and the reset reports its grants not ended. No number of rows in a store decides the outcome, and no store is read a page at a time or against a read bound. A store that fails no longer stops the stores after it. A store that offers no set-wise delete is never walked: holding a row of the account, it fails to end.

The outcome's shape is unchanged. Its counts still count rows ended. `failed` now also counts, once each, the API keys, linked sign-ins and sessions the revocation ended that a later read still answered live; the grant stores still count as one failure together when any of them fails, a row read after its store's delete included.

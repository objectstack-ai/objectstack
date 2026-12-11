---
'@objectstack/plugin-auth': patch
---

fix(auth): a forced reset ends every way back in before it ends sessions, without a row cap

Clause-②: no
Metadata-protocol: none

The revocation shared by the administrator's forced reset, `os user set-password` and the boot-time retirement of a development-seed credential now reads every API key and every linked sign-in of the account whole, a page at a time, as it already read sessions; no number of rows leaves any of them standing. It ends the ways back in (API keys, linked sign-ins, authorized apps) before it ends sessions, then reads the ways in again, and settles only on a read of them, taken after the last read of the sessions, that ends nothing. A revocation that does not settle reports itself incomplete, as a refused write does; so does a row it ended that a later read still answers live, counted once. A refusal that a later pass lands is not counted. Every reset's read of an OAuth or device store asks for a page at a time and stops, reporting the grants not ended, when the store still answers rows after a bounded number of reads. The outcome's shape and counts are unchanged.

---
'@objectstack/cli': patch
---

docs(cli): the README's `os g agent` paragraph now teaches the ADR-0164 rule

Clause-②: no
Metadata-protocol: none

The CLI README still said `agent` is retired because agents are platform-internal. Since ADR-0164 a package may declare an agent of its own (a job run on one record, not a chat agent). The paragraph now says that `os g agent` stays retired because no scaffold is maintained for that shape, and points to a hand-written `defineAgent` file listed under `agents` in your stack, as the command itself says. Skills stay the primary way to extend the chat agents `ask` and `build`. The quick-start table and the AI docs index follow.

Text only. Nothing an author can write, and nothing the platform does, changes.

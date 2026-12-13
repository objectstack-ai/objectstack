---
'@objectstack/cli': patch
'@objectstack/skills': patch
---

fix(cli): `os g agent` no longer tells you agents are platform-internal

Clause-②: no
Metadata-protocol: none

`os g agent` stays retired, and its refusal now gives the reason that is true today. Since ADR-0164 a package may declare its own agent: a job that runs its `instructions` on one record and writes the answer to the field `writeBack` names. The refusal used to say that agents are platform-internal (ADR-0063 §2) and that an agent you author "never appears". It now says:

- **Why the command is gone.** No scaffold is maintained for a package agent, so the command writes nothing.
- **What to write instead.** A `defineAgent` file by hand, listed under `agents` in your stack, with `name`, `label` and `instructions`.
- **What `os validate` refuses on it.** A platform name (`ask`, `build`), `surface: 'build'`, `access` or `permissions`, and a `build`-surface skill.
- **Where skills fit.** The chat agents `ask` and `build` stay the platform's, and `os g skill <name>` is still how you extend chat.

The comment at the top of the file `os g skill` writes drops the same "agents are platform-internal" sentence. The CLI reference and the AI overview in the docs say the same as the command, and the `objectstack-platform` skill's eval for "scaffold an object, a flow and an AI agent" expects the hand-written `defineAgent` answer.

The command still exits 1 and still writes nothing. A script that greps its output for `ADR-0063` or `platform-internal` no longer matches.

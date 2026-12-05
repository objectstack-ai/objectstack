---
'@objectstack/scenarios': patch
---

docs(scenarios): `skill-evals --skills-from VERSION` takes its cases from the checkout

Clause-②: no
Metadata-protocol: none

The `@objectstack/skills` package no longer carries each skill's `evals/` directory, so a round over a published version grades that version's bundles against the eval cases (and case files) in the repository checkout's `skills/`. The README's `--skills-from` lines say so, and `round.json` records both trees. A round over the workspace is unchanged.

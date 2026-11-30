---
'@objectstack/skills': patch
---

docs(skills): the `objectstack-platform` always-on capabilities eval no longer fails an answer for showing the `--preset minimal` form

Clause-②: no
Metadata-protocol: none

`skills/objectstack-platform/evals/config-plugins-ops.json`, eval 20 (must `storage` and `settings` be listed in `requires:`?): the expected answer says the two are always-on and that under `--preset minimal` "they must be listed", while `must_not_contain` forbade `requires: ['storage', 'settings']`, the spelling of exactly that listing. An answer that got the question right and showed the minimal-preset form was graded a fail. The forbidden literal is dropped; `must_contain: ["--preset minimal"]` still requires the answer to scope the listing to that preset. The case has a new case hash, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run. The prompt, the expected answer and every other eval are unchanged.

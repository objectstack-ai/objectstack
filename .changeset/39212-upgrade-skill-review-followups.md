---
'@objectstack/skills': patch
---

docs(skills): the objectstack-upgrade skill gives the replay command in its general form

Clause-②: no
Metadata-protocol: none

The "green `validate` is not enough" trap in the objectstack-upgrade skill now names the replay as `--from <floor> --to <target>`, so an agent upgrading across a range other than 18 → 19 no longer has to infer it from the one literal the Quickstart shows. The first eval case's expected answer says which 19 CLI refuses a `'^18'` range: one cut after `19.0.0-next.3`; `next.3` itself warns and lets it through. One over-long line in the 18 → 19 reference is wrapped. No token ceiling moves.

---
'@objectstack/cli': patch
'@objectstack/verify': patch
---

feat(cli,verify): `os run` runs one hook, action or job of the app

Clause-②: yes
Metadata-protocol: none

`os run hook NAME`, `os run action NAME` and `os run job NAME` run that one item once and print its result, or its refusal or error with the source file and line, its `ctx.log` lines, and what it wrote. Each run boots the app from its source on a new in-memory database with the seed data, and nothing is kept afterwards. No mail, SMS or webhook is sent.

A hook runs through the write that fires it: `--input` alone inserts, `--record` with `--input` updates, and `--record` alone deletes, which the first line of the output says. An action runs through its HTTP route, on `--record` and with `--input` as its parameters. `--as` names an account the app declares in `demoStaff`. The command exits 0 when the item was accepted, and 1 when it was refused, failed or did not run.

`@objectstack/verify` exports `runItem` and the types `ItemRunRequest` and `ItemRunReport`, which the command is built on. `runFlowProof` now reports `no_automation` for an app without the automation service; before, it threw.

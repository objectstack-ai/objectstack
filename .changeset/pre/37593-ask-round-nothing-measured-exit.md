---
'@objectstack/scenarios': patch
---

fix(scenarios): `run-scenarios` exits 3 when a card's ask mode asked none of its planned turns

Clause-②: yes (widening)
Metadata-protocol: none

A round whose ask host app never became ready (`objectstack dev exited before it was ready`), whose build was not installed, or whose every turn failed before the driver ran it used to exit 0, so a round that measured nothing read as a clean one until someone opened the scorecard. The command now exits **3** when any card's ask mode asked 0 of its planned question, dataset-question and operation turns, and prints one `nothing measured: <card>: ask mode asked 0 of N planned turns — <reason>` line per such card. 3 stands apart from 1 (a thrown error) and 2 (a refused argument), as `skill-evals` exits 3 when its quota stop leaves turns not run.

New exports on the `./runner` entry: `askPhaseNotRun(card, run)` (why a card's ask mode measured nothing, or `undefined`), `NOTHING_MEASURED_EXIT` (3) and `NO_VERIFIED_BUILD` (the existing skip text, now named; its bytes are unchanged).

Every run record is written exactly as before; nothing is added to it. Only ask mode counts: scratch, template and door modes run an authoring turn first, whose Build half is a measurement however the rest goes, and an ask mode skipped because the same run's scratch build was measured and did not pass leaves that build's fail as the round's result. A scratch mode that measured no Build half (a scaffold or namespace skip, an authoring turn that did not finish) leaves the round with nothing measured, so it exits 3. `gallery-refresh` runs scratch mode only, so its exit is unchanged.

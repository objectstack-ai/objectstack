---
'@objectstack/scenarios': patch
---

fix(scenarios): `run-scenarios` exits 3 when a card's ask mode asked none of its planned turns

Clause-②: no
Metadata-protocol: none

A round whose ask host app never became ready (`objectstack dev exited before it was ready`), whose build was not installed, or whose every turn failed before the driver ran it used to exit 0, so a round that measured nothing read as a clean one until someone opened the scorecard. The command now exits **3** when any card's ask mode asked 0 of its planned question, dataset-question and operation turns, and prints one `nothing measured: <card>: ask mode asked 0 of N planned turns — <reason>` line per such card. 3 stands apart from 1 (a thrown error) and 2 (a refused argument), as `skill-evals` exits 3 when its quota stop leaves turns not run.

Every run record is written exactly as before; nothing is added to it. Only ask mode counts: scratch, template and door modes run an authoring turn first, whose Build half is a measurement however the rest goes, and an ask mode skipped because the same run's scratch build did not pass leaves that build's fail as the round's result. `gallery-refresh` runs scratch mode only, so its exit is unchanged.

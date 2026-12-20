---
'@objectstack/scenarios': patch
---

feat(scenarios): `objectstack-scenarios background` grades agents that run in the background on an existing environment

Clause-②: no
Metadata-protocol: none

A new command, `objectstack-scenarios background` (`run-scenarios background` in a checkout), grades the customer agents an environment runs after a record is saved. For every case of a background card it creates the record, waits for the agent's background run on it to end, grades the field the agent wrote against the case's gold answer, and reads the run's own row for its duration. It writes one record per card and prints each card's pass rate, mean score and duration.

- **The target is an existing environment.** The open edition runs no agent in the background, so the command boots nothing: it reads its target from `OS_SCENARIOS_TARGET_URL` with `OS_SCENARIOS_TARGET_EMAIL` and `OS_SCENARIOS_TARGET_PASSWORD`, or `OS_SCENARIOS_TARGET_API_KEY`. It calls no model itself; every live round spends the target's AI allowance. Use a dedicated environment: each case creates a record there.
- **Background cards.** A new card kind (`label` or `summary` grader, deterministic) names the agent, its write-back field and trigger, and the cases. The command reads the published agent first and stops before creating anything when it writes elsewhere or has another trigger, or when the target serves no agent runs.
- **What is measured.** A run that failed scores 0; a run skipped, still running at `--timeout` or never listed is not measured. Tokens read "not measured" until the run record carries a count. A round in which no run ended exits 3.
- **Record and replay.** `--record-wire FILE` saves the round's exchanges with credentials, cookies and the base URL left out; `--wire recorded:FILE` replays them with no target.

Nothing changes for `run`, `summary` or the existing cards.

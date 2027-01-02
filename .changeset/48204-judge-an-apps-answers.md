---
'@objectstack/scenarios': patch
---

feat(scenarios): judge the recorded answers to the questions of a real app

Clause-②: no
Metadata-protocol: none

- A real app can keep its questions in its own repository as an **app card** (top-level `app` key) and have a recording of the answers judged: `run --cards DIR --modes ask --driver recorded:FILE`. A question names who asks, the fixed day, and what the answer must come to: the measure, figures that must and must not be there, figures the asker may not get, a decline, names and days, a source line, and words for a person to judge.
- Each answer is passed, failed, left to judge or not measured. Words, and whatever else code cannot decide, are never counted as a pass: the round exits with the new code 4 unless every answer passed. Only app cards use code 4.
- The table, the record and `summary` hold no reply and no expected figure. `--details FILE` writes both to a private file, which is refused inside a git checkout.
- Starting the app, calling its setup and asking the questions live is not in the runner yet, and a run that would need it is refused.
- The cards of today load, replay and score as before.

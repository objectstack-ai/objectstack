---
'@objectstack/scenarios': patch
---

feat(scenarios): run the questions of a real app live

Clause-②: no
Metadata-protocol: none

- A round over app cards now asks the app itself: `run --cards DIR --modes ask --template dist/objectstack.json`. The runner starts the built file on a fresh database in a blank project of `--create-version`, runs the card's `app.setup` command, and asks each question over MCP with its person's own key.
- The setup reads the address, the administrator, the fixed day and the people on stdin, and writes one API key for each person to a private file. Nothing is asked, and the round exits 3 with the reason, unless it exits 0 and every key opens the MCP door and belongs to a user of its own who is not the administrator.
- Every key, and the administrator's password, is replaced by `[key of PERSON]` in all that is printed, recorded or written, also where a client escaped or encoded it. `--record` and `--details` are refused inside a git checkout and written for their owner alone.
- The numbers of a list inside a sentence, `Four people: (1) Ada, (2) Ben`, are no longer read as figures of an answer to an app card.
- The cards of today load, run, replay and score as before.

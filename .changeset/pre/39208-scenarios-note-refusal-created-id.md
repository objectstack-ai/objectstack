---
'@objectstack/scenarios': patch
---

fix(scenarios): the run grader's refusal reading and the replay's created-id reading take a tool body followed by the CLI schema note

Clause-②: no
Metadata-protocol: none

Two readings still parsed a tool output as whole text, so a body the agent CLI followed with its "input schema was not in your prompt" note read as nothing. In the run grader, a coded `{ error }` refusal with the note was not a refusal to the leak check, while the served-keys reading already took that body. In the replay, a recorded `create_record` or `run_action` answer with the note named no created row, so later writes were re-sent with the recorded id instead of the live one. Both now read through the shared `outputJson`, as the rest of the scorer does; an output without the note reads as before.

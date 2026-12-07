---
'@objectstack/spec': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec,console): the chat protocol carries an explicit stop for a turn, and the console's Stop sends it

Clause-②: yes (widening)
Metadata-protocol: none

Stop in the AI chat used to close the stream only. The server was never told, so the turn kept running its remaining rounds, stored them and drew on the AI allowance. Ruled on objectstack-ai/objectstack#39750 (ruling A, 「A 真停(推荐)」): Stop really stops.

- **Spec (`@objectstack/spec/api`)**: new `POST /api/v1/ai/conversations/:id/turns/:turnId/stop`, declared in `ai-turn-stop.zod.ts`. Success `data` is `StopAiTurnResponseSchema` (`conversationId`, `turnId`, `outcome`), with `outcome` one of `stopped`, `already_stopped`, `already_ended`. Idempotent, and safe to race the turn: a stop that arrives before the turn starts holds it stopped. Refusals use standard codes only (`AiTurnStopErrorCodeSchema`): 403 for a conversation that is not the caller's, 404 for one that does not exist, plus the AI door's 401, 501 and 503. The route is served by the cloud AI service; until it ships, the console's stop gets no `stopped` answer and nothing changes on screen.
- **Spec (`@objectstack/spec/ai`)**: `TurnEndSchema` gains optional `stopped`. The server stores the stopped turn's end with `stopped: true`, so a reloaded conversation still shows the turn as stopped. Absent reads as `false`. An older console that still reads `TurnEndSchema` closed treats a turn end carrying the key as no turn end, which only hides Continue, and a stopped turn offers none.
- **Console**: with `turnStopApiBase` (the AI page and dock pass the AI service base), Stop first sends the stop for the turn in flight, then closes the stream. The turn's last message shows "Stopped · Changes already made are not undone." only when the server answers `stopped` or `already_stopped`, or the stored turn end says `stopped: true`. New keys `chatbot.turnStopped.label` and `chatbot.turnStopped.note`, in every shipped locale.

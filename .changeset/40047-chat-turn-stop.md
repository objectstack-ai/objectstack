---
'@objectstack/spec': minor
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec,console): the chat protocol carries an explicit stop for a turn, and the console's Stop sends it

Clause-②: yes (widening)
Metadata-protocol: added

Stop in the AI chat used to close the stream only. The server was never told, so the turn kept running its remaining rounds, stored them and drew on the AI allowance. Ruled on objectstack-ai/objectstack#39750 (ruling A, 「A 真停(推荐)」): Stop really stops.

- **Spec (`@objectstack/spec/api`)**: new `POST /api/v1/ai/conversations/:id/turns/:turnId/stop`, declared in `ai-turn-stop.zod.ts`. Success `data` is `StopAiTurnResponseSchema` (`conversationId`, `turnId`, `outcome`), with `outcome` one of `stopped`, `already_stopped`, `already_ended`. Idempotent, and safe to race the turn: a stop that arrives before the turn starts holds it stopped (kept at least 10 minutes). A stopped turn is never run again: a retry by its `turnId` or a resume by `resume.turnId` runs nothing and answers a stream carrying only the stopped turn end. A stop of a turn that ended resumable answers `stopped` and takes the resume away; `already_ended` answers only a turn that ended for good. Refusals use standard codes only (`AiTurnStopErrorCodeSchema`): 403 for a conversation that is not the caller's, 404 for one that does not exist, plus the AI door's 401, 501 and 503. The route is served by the cloud AI service; until it ships, the console's stop gets no `stopped` answer and nothing changes on screen.
- **Spec (`@objectstack/spec/ai`)**: `TurnEndSchema` gains optional `stopped`. The server stores the stopped turn's end with `stopped: true` and `resumable: false` on the turn's last stored message, whatever its role (`AiConversationMessageSchema.turnEnd`): with no answer stored after the stop, that can be the person's own message or a `tool` row. A reloaded conversation still shows the turn as stopped. Absent reads as `false`. An older console that still reads `TurnEndSchema` closed treats a turn end carrying the key as no turn end: on that turn it draws no Continue.
- **Console**: with `turnStopApiBase` (the AI page and dock pass the AI service base), Stop first sends the stop for the turn in flight, through the host's authenticated `apiFetch` with cookies, then closes the stream. Until cloud#5516 serves the route, the turn still runs on the server as before. The turn's last message shows "Stopped · Changes already made are not undone." only when the server answers `stopped` or `already_stopped`, or the stored turn end says `stopped: true`. The history reload reads a stored turn end from the person's message or a `tool` row too, so the label survives a reload when no answer was stored. New keys `chatbot.turnStopped.label` and `chatbot.turnStopped.note`, in every shipped locale.

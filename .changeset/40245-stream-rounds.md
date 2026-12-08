---
'@objectstack/spec': minor
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

feat(spec,console): a round's text can stream live and be taken back as narration

Clause-②: yes (widening)
Metadata-protocol: added

- `AiAgentChatRequestSchema` gains an optional `streamRounds`. `true` says the client can take text back, so the server may send the text of a round that can call tools as the model writes it. Absent or `false`, the stream is unchanged, and a server that does not know the field ignores it.
- `@objectstack/spec/ai` exports `ROUND_NARRATION_PROVIDER_METADATA`, the mark on a text part whose round went on to call tools, and its reader `isRoundNarrationPart`.
- The console's chat sends `streamRounds: true`. Marked text leaves the answer, is drawn with the turn's steps when they are expanded, and is not sent back to the agent. "How this was computed" is drawn once the answer has ended.
- After a dropped stream the console keeps looking for the turn's stored answer, as it does after Stop, and shows it in place of the error.

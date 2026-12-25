---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(chat): Continue, then Stop or a broken stream, keeps the text that streamed since

Clause-②: yes (widening)
Metadata-protocol: none

After Continue, pressing Stop, or losing the connection, put the answer from before the Continue back on the screen, and the text that had streamed since was gone until a reload.

- The streamed text stays, and the answer the Continue gave replaces it once the server has stored it, without a reload. This holds after a second Continue too.
- When the connection is lost, the console now keeps looking for the stored answer after its first read fails. This holds for a first answer as well as for a continued one.
- A continued answer whose stream breaks off, and whose stored answer does not arrive, shows Retry as any other answer does.
- An answer the person stopped offers no Continue.
- Retry and Regenerate in a conversation opened from history name the turn the question was stored under, not the id of its stored row. The server recognises the turn, as it does in a live conversation, so the question is not run and stored a second time. This holds for a turn with two stored answers too: the request ends on the question.
- After a Retry or Regenerate of a turn that Continue carried on, the console draws the conversation as the server holds it, all its answers and tool steps included. Before, only the last answer was there until a reload. While the request waits, the earlier answers are not on screen. A message sent before they are back does not lose them: the console reads the conversation again when that message has been answered or refused, and after a Stop or a broken stream once its answer is stored.
- Retry and Regenerate do nothing while a request runs.

For a host of `useObjectChat`: after a Continue, the turn that `onStopped` names carries `resumedAnswerIn(messages)`, which says whether the stored conversation holds the answer that Continue gave. `onError` gets the same turn as an optional second argument. The new optional `onRerunEnd` is called when a Retry or Regenerate of a carried-on turn has been answered; its turn carries `carriedOn: true`, as in `onStopped` and `onError`, and says that the conversation is to be read and drawn again. A host that restores a turn as two answers should wire it: without it, a Regenerate of that turn now leaves its last answer alone on screen until the host reads the conversation again, where the first answer used to stay. The chat components this package registers for schemas do not wire it. Nothing else to migrate.

---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(chat): Continue, then Stop or a broken stream, keeps the text that streamed since

Clause-②: yes (widening)
Metadata-protocol: none

After Continue, pressing Stop, or losing the connection, put the answer from before the Continue back on the screen, and the text that had streamed since was gone until a reload.

- The streamed text stays, and the answer the Continue gave replaces it once the server has stored it, without a reload.
- A continued answer whose stream breaks off, and whose stored answer does not arrive, shows Retry as any other answer does.
- An answer the person stopped offers no Continue.

For a host of `useObjectChat`: after a Continue, the turn that `onStopped` names carries `resumedAnswerIn(messages)`, which says whether the stored conversation holds the answer that Continue gave. `onError` gets the same turn as an optional second argument. Nothing to migrate.

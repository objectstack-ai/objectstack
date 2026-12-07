---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): after Stop, the console chat shows the stopped turn's answer once the server has stored it, so it is not asked for twice

Clause-②: no
Metadata-protocol: none

- `useObjectChat` takes a new `onStopped` callback (API mode). It fires after the person's Stop ends a turn and names that turn (`StoppedTurn`, exported): a resume's `resume.turnId`, otherwise the request's top-level `turnId`. The AI SDK's Stop never reaches `onError`, so a host that reconciles the thread with the store only on errors never learned of it. The stop the SDK makes itself when the chat unmounts does not fire it.
- The stop `useObjectChat` returns in API mode is now that tracked Stop; it still stops the request as before.
- The console chat pane looks for the stopped turn's answer in the stored conversation, at once and then a few more times over about a minute and a quarter while the server may still be finishing it, and shows it once it is there. It takes only an answer stored under the stopped turn's id, and stops looking when the person sends again or another request (Regenerate, Continue) runs.

---
'@objectstack/types': patch
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
---

fix(service-automation,runtime): a hook that crashes in a flow's write is masked, and one that refuses on purpose is read in its own words

Clause-②: yes (widening)
Metadata-protocol: none

- **A crash.** When a record hook crashes, or its sandbox stops it, a plain write answers "Internal server error". When a flow made the write, the answer carried the crash text, the hook's name and the node's id. The trigger route, a `type: 'flow'` action, a declared `type: 'flow'` endpoint and a resumed run now answer "Internal server error" too. The status (`400`), the code (`FLOW_FAILED`), `details.summary` and the flow's own `errorMessage` stay, and the full text stays in the run log and the server log.
- **A refusal on purpose.** `throw new Error('The note is closed for this month.')` in a hook body, with no status, now reaches the caller as `details.innerRefusal`, `{ code: 'HOOK_ABORTED', message }`, so the Console shows that sentence alone. A hook that did declare a status had the wrapper text (`hook '…' (object=…) threw: …`) in `innerRefusal.message`; it now has the sentence alone.
- **`create_record` over a list** goes on past the same records as before: those whose refusal declares a 4xx status.
- `@objectstack/types` exports `HOOK_FAULT_MARK`, `HookFaultMark` and `carriesHookFault`, the mark a failed run carries from the engine to the doors. It is a symbol key, so no JSON answer holds it.

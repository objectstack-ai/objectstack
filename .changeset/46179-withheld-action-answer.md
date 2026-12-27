---
'@objectstack/runtime': patch
---

fix(runtime): a call to an action the caller may not see no longer answers that the app forgot to declare it

Clause-②: no
Metadata-protocol: none

An action that names a field the caller may not read (in its `visible`, a param, a patch) is withheld from that caller, and a run is answered exactly as an unknown name is. The words were true of the unknown name alone: "has no declaration — add `defineAction(…)`". The reader looked for a fault in the app, and there was none.

Both cases now get one text that is true of both:

> There is no action 'approve' on 'invoice' that you can run. It may not be shown to you, for example because it names a field that you may not read, or it may not be declared: an app declares it with `defineAction({ name: 'approve', … })`, or registers the handler under a declared action's `target`.

The two answers are still identical, so nobody learns from them that a hidden action exists. The status (`404`) and the code (`RESOURCE_NOT_FOUND`) are unchanged, over REST `/actions` and MCP `run_action` alike. A handler that has no declaration is still listed at startup under `[action-governance]`.

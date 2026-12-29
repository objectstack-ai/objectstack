---
'@objectstack/types': patch
'@objectstack/runtime': patch
---

fix(runtime,types): an action whose own code crashed says so, and whether anything was saved

Clause-②: no
Metadata-protocol: none

When the `body` of an action crashed (a `TypeError`, a name that is not declared, a call to a method that does not exist, such as `ctx.api.findOne(…)`), its answer was a bare `500 INTERNAL_ERROR`, `Internal server error`. A person and an AI agent could not tell whose fault it was, whether anything was saved, or whether to try again.

The status and the code are the same. The sentences are new, at `POST /api/v1/actions`, on the MCP tool `run_action` and for an action approved in the app:

- **`message`**, for the developer or the agent: "Action 'post_receipt' did not finish: an error in its own code stopped it. Nothing it wrote was saved. Do not send the same call again: it will not help until the app's author fixes the action. The error is in the server log."
- **`userMessage`**, for the person, in the language of the request (all eleven platform languages) and with the action's label: "“Post receipt” could not finish because of an error in the app. Nothing was saved. Trying again will not help. Please tell your administrator."

When the action had written outside a `ctx.api.transaction()`, or had committed one, both say instead that what it wrote may have been saved, and to look at the record first.

The text of the error stays out of the answer, as before, also when the thrown `TypeError` declares a status, a code or a `userMessage` of its own. It is in the server log. A refusal the body throws, a time limit, a database fault, a crash in an in-process handler and a crash in a record hook the action's write sets off answer as before.

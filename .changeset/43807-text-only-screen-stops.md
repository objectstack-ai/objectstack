---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/runtime': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': patch
---

feat(automation): a flow screen that holds only text stops and waits by default

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: follow-up #44275

A `screen` with no fields that has a `title` or a `description` now stops and waits for the user on a run a person started (from the app, the trigger route, or a `type: 'flow'` action over REST or MCP `run_action`), so a confirmation the author wrote is shown before the flow goes on. Before, it passed through unless the author set `waitForInput: true`, and the data was saved without the confirmation ever being shown.

- A run with no person behind it keeps passing through: a record-change, schedule, time-relative or webhook run, a call to a declared `type: 'flow'` endpoint (signed-in or guest), and a run the system principal starts. A `subflow` or `map` child answers as its parent's run does.
- Screens with fields are unchanged. A field-less screen with neither a title nor a text still passes through. A screen the caller already answered still does not pause.
- The step counter counts such a screen ("Step 2 of 2"), and the screen before it says Next.
- MCP `run_action` answers with the run paused and the screen (`fields: []`); `resume_run` with `values: {}` continues it.
- A run started through a declared `type: 'flow'` endpoint now carries the webhook's `api` event instead of the trigger route's `manual` (its run log records `trigger.type: 'api'`, and a script step reads `event: 'api'`), so for an API caller, signed-in or a guest, a text-only screen with `waitForInput` unset passes through. A screen set to stop (`waitForInput: true`), unanswered fields, an object form, an approval or a wait still parks the run, and a guest cannot resume it. A request body's `event` does not change the event.
- In Studio the setting reads "Stop for the user to confirm" ("停下来等用户确认") and shows what the screen does in its flow: ticked in a flow a person starts, unticked in one a record change, schedule or webhook starts. Turning it back on after turning it off removes the key again rather than writing `true`. The Debug run stops on such a screen as the engine does, reading the flow's own `type` too. New keys `engine.inspector.flowNode.screenStopOwnHelp`, `screenStopUnattendedHelp` and `screenStopEmptyHelp` in the en and zh studio packs widen the published `@object-ui/i18n` `./namespaces/studio` key face.

Upgrade note: existing flows now stop on such a screen when a person starts them; endpoint calls keep passing through. To keep one passing through, set `waitForInput: false` on it, or turn "Stop for the user to confirm" off in Studio.

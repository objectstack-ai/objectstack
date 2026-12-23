---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@object-ui/app-shell': minor
---

feat(automation): a flow screen that holds only text stops and waits by default

Clause-②: no
Metadata-protocol: semantic
Skills-docs: follow-up owed — skills/objectstack-automation/references/examples-flows.md

A `screen` with no fields that has a `title` or a `description` now stops and waits for the user on a run a person started (from the app, the trigger route, or a `type: 'flow'` action over REST or MCP `run_action`), so a confirmation the author wrote is shown before the flow goes on. Before, it passed through unless the author set `waitForInput: true`, and the data was saved without the confirmation ever being shown.

- A run with no person behind it keeps passing through: a record-change, schedule, time-relative or webhook run, and a run the system principal starts. A `subflow` or `map` child answers as its parent's run does.
- Screens with fields are unchanged. A field-less screen with neither a title nor a text still passes through. A screen the caller already answered still does not pause.
- The step counter counts such a screen ("Step 2 of 2"), and the screen before it says Next.
- MCP `run_action` answers with the run paused and the screen (`fields: []`); `resume_run` with `values: {}` continues it.
- In Studio the setting reads "Stop for the user to confirm" ("停下来等用户确认"), drawn on by default, and the Debug run stops on such a screen as the engine does.

Upgrade note: existing flows now stop on such a screen. To keep one passing through, set `waitForInput: false` on it, or turn "Stop for the user to confirm" off in Studio.

---
'@objectstack/skills': patch
---

docs(skills): the automation skill says when a `screen` with only text stops for the user

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

A `screen` with a `title` or a `description` and no fields now stops on a run a person started, and the automation skill did not say so. An author or agent writing a confirmation screen could not tell that it stops, or added `waitForInput: true` by habit. The `screen` row of `objectstack-automation/references/examples-flows.md` now says:

- Such a screen pauses by default where a person started the run, so `waitForInput: true` is not needed there. `waitForInput: false` skips it and `waitForInput: true` stops every run.
- With `waitForInput` unset, a run no person started passes it: a record change, a schedule, a webhook, a call to a declared `type: 'flow'` endpoint.
- Over MCP, `run_action` returns the paused screen with `fields: []`, and `resume_run` with `values: {}` continues it.

The file is at the token count it had (6627). The new sentences are paid for by restatements cut from the same file, each of which keeps another home:

- The `schedule` row of Flow Types repeated the sentence of `SKILL.md` § Flows on the cadence and the date sweep; it now points there.
- The `api` row named a section title that the file's own link to `integration-recipes.md` already gives.
- The `screen` row said twice that Next / Submit and the step counter are not authored; `SKILL.md` and the `progress` sentences of the row keep it.
- The note above the long example said in two ways that nodes connect through `edges` and not `next`, and that one `update_record` call needs no loop.
- Two comments in that example repeated the `http` row of `SKILL.md` (a flow's `url` and `headers` are served to its readers) and what the `{today}` query placeholder is.
- The date-equality paragraph announced the one-day window that its next sentence spells out.

Nothing an author can write changes.

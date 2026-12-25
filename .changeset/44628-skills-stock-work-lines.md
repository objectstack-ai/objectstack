---
'@objectstack/skills': patch
---

docs(skills): the skills teach what the stock work added to hook bodies, units, reports and dashboards

Clause-②: no
Metadata-protocol: none

An agent that builds an app from the skills alone did not know these, because each was documented only on the docs site:

- **`objectstack-data`, record hooks.** `ctx.timezone` names the organization's time zone, and the reference shows how a body turns a moment into the organization's day: `new Date().toISOString().slice(0, 10)` is the UTC day. `ctx.currency` is the organization's default currency, and `undefined` when none is set. `updateEach` changes many records, each with its own values, in one call, in place of a loop of `update`. A hook, a `script` action or a job can take its code from a function in `src/logic/` (`handler` with `capabilities`), which `os build` bundles into the sandboxed body; the reference no longer calls that form deprecated. `os generate types` and the typed contexts (`HookContext<'object', 'event'>`, `ActionContext`, `JobContext`) are named, and the troubleshooting entry says a failed body's log line names the line and column.
- **`objectstack-data`, field types.** `unitConfig.baseQuantity` stores a quantity a second time in its base unit (bought by the box, issued by the piece), with the factor it used.
- **`objectstack-ui`, dashboards and reports.** A widget's `emptyState` and where it is refused; a filter on a `formula` field is refused in every analytics filter, and what to filter on instead; decimals in brackets in a measure's `format` (`0,0.[00000]`); a report's `hideZeroRows`. The `script` row of the action types names the `logic/` form.

Each file pays for part of its new text by deleting text it said twice; three files grow by the measured rest. Nine eval cases cover the new text.

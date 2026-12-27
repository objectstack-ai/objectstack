---
'@objectstack/service-automation': patch
'@objectstack/verify': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
'@objectstack/plugin-audit': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(automation): a notification about a deleted record no longer opens the record that is gone

Clause-②: no
Metadata-protocol: none

- A `notify` step that names no link opens the record its flow is about. In a flow that starts when a record is deleted, that record is gone, and the notification opened a page that does not exist. It now has no link. A flow the delete flow calls has none either; a `map` step's items, which are stored records, keep theirs.
- When saving or publishing raises many findings, the message lists the first five, each on its own line, and then says how many more there are. The title still counts all of them.
- `@objectstack/verify`: `flows.resume` takes an optional `screenNodeId`, the screen the input answers. The run refuses the input, 409, when it shows another screen.
- The MCP tool text of `import_object` also names the digits its review lists, and the connection's skill text, also in the console's download, says when `resume_run` can tell two screens apart: the flow's author gives them different node ids.
- Two code comments on the audit row of "Run Again" name the answer that writes no row (501), and one on the refusal notice says when the notice has no text. Behaviour is unchanged.

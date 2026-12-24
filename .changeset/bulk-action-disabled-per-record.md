---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): an action run on several selected rows asks `disabled` for each row

Clause-②: no
Metadata-protocol: none

An action whose `disabled` reads the record was judged once against the page when it ran on a selection. On a plain list every record was refused with "Action is disabled", or a locked record ran too; on a record page's related list the page's own record decided for every selected row.

The selection bar now asks `disabled` for each selected record, by the rule the row menu uses. The run covers the records it does not hold for, and the dialog counts the rest as skipped, as it does for `visible`. An action with `execution: 'aggregate'` receives only the records that passed.

When `disabled` holds for the whole selection, the button, its menu items and its command palette entry are off and show the action's `disabledReason`. A `disabled` that reads no record, such as `features.frozen`, also greys the button while it is true.

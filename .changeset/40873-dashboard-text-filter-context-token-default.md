---
'@object-ui/core': patch
'@object-ui/plugin-dashboard': patch
---

fix(dashboard): a context token as a text global filter's default shows the session value the query uses

Clause-②: no
Metadata-protocol: none

A dashboard global filter that is not of type `date` and whose default is a context token (`{current_user_id}`, `{current_org_id}`) now opens with the signed-in user's or the active organization's id in the filter bar, the same value the widgets' query filters on.

Before, the filter bar showed the placeholder text `{current_user_id}` while every widget's query already resolved it to the signed-in user, so the value on screen and the value in the query differed. While the session is still loading (the organization list has not answered), a dashboard whose default needs a value that is not known yet waits: it draws its header, its filter row and each widget's card with loading placeholders inside, and opens with the resolved value once the session answers; it never shows the placeholder text and never queries without the filter. A default the session does not have (no active organization) stays as declared, and the query matches nothing, as before. A `type: 'date'` filter, a literal value, a date macro and a placeholder inside a longer string are unchanged.

`resolveDashboardFilterDefs` in `@object-ui/core` takes an optional second argument, the filter-token scope (`useFilterScope()` in `@object-ui/react`); without it the defs are resolved as before. A def whose default waits on the session carries `awaitingSession: true`. No metadata changed. Nothing to migrate.

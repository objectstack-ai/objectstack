# App Navigation & Run Modes

Register the App under `defineStack({ apps: [...] })`.

⛔ **At most one App per package**:
`defineStack` refuses a second app in a `type: 'app'` and a
`type: 'module'` package alike. **One product, one app**: a module adds its
entries to it (second example). A further app only when other people use it
for other work: it goes in a module of its own with the objects it shows (gone
when it is disabled), and the suite composes with
`composeStacks(stacks, { manifest: 'preserve' })`, which serves each app under
its own package id; a flat composition puts them under one and is refused.
Audiences sharing a product stay `requiredPermissions`-gated groups
**inside** its app.

- **Label**: what people do there (`HR`, `Sales`); the brand stays on the
  package.
- **One entry per object**; its views switch on the list: a "My" and an "All"
  list are two views, not two entries. A view is an entry only as another
  person's daily work whose menu lacks the object. Different
  views for different people: two entries, one label, opposite `visible`.
- **None for a child object** reached from its parent's record page, **nor for
  the platform's** approvals, notifications and tasks (`sys_task`): Home and
  the workbench menu have them. An app's own task object keeps its entry.
- **Groups**: none under about six entries; then one per business area, not
  per module, never for one entry.
- **Colour**: give every object a `color`, one per business family
  (objectstack-data → `references/examples-objects.md`): its entry's icon sits
  on its tile.

Keys by type ([the ten](../SKILL.md#navigation-item-types); `label`, `icon`
on all but `separator`): `group` `expanded`, `children[]`; `object`
`objectName`, `viewName?`, `recordId?`, `filters?`; `dashboard`
`dashboardName`; `report` `reportName?`; `page` `pageName`; `url` `url`
(as `/apps/crm/lead`; `//host`, `./x` or a template is refused),
`target?` (`'_blank'`: a new tab);
`action` `actionDef` (`{actionName, params?}`); `component` `componentRef`
(a colon-joined registry key, `metadata:resource`), `params?`; `doc` `book?` /
`doc?` (one required).

> **`requiresObject` / `requiresService`** hide an item whose optional
> system object or kernel service is missing.
> `AppContextSelector` ids (e.g. `{active_package}`) resolve in navigation
> `recordId` / `params` only: filters are not evaluated with the sidebar's
> selector state.

**A record only the server can name** (its id differs per organization):
`nav_our_company` below; `path` selects the id itself (`{data.id}` is no
template). Never a `url` item over a path that redirects there: each click
reloads the console and the item is never marked. Hidden until the read answers
an id (pending, refused, failed or empty); it never opens the list instead.

<!-- os:check -->
```typescript
import { App } from '@objectstack/spec/ui';

export const CrmApp = App.create({
  name: 'crm_enterprise',
  label: 'Sales',
  icon: 'briefcase',
  branding: { primaryColor: '#4169E1', logo: '/assets/crm-logo.png', favicon: '/assets/crm-favicon.ico' },
  navigation: [
    {
      id: 'group_pipeline', type: 'group', label: 'Pipeline', icon: 'chart-line', expanded: true, // six with the module's
      children: [
        { id: 'nav_lead', type: 'object', objectName: 'lead', label: 'Leads', icon: 'user-plus' },
        // One entry: the board and "my deals" are its list's views.
        { id: 'nav_opportunity', type: 'object', objectName: 'opportunity', label: 'Opportunities', icon: 'columns-3' },
        { id: 'nav_our_company', type: 'object', objectName: 'account', recordId: '{data}', label: 'Our Company', icon: 'building-2',
          dataSource: { provider: 'api', read: { url: '/api/v1/data/account?is_own_company=true&top=1' }, path: 'records.0.id' } },
      ],
    },
    { id: 'nav_dash', type: 'dashboard', dashboardName: 'crm_sales_dashboard', label: 'Dashboard', icon: 'chart-bar' },
    // No `reportName`: the app's report index; the console adds none:
    { id: 'nav_reports', type: 'report', label: 'Reports', icon: 'library' },
  ],
});
```

A module's manifest (a code package) adds its entries, into a `group` the app
declares; an id it lacks lands them at the top level with a
`nav_contribution_group_missing` warning:

<!-- os:check -->
```typescript
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: {
    id: 'com.acme.orders', name: 'Orders', version: '1.0.0', type: 'module',
    navigationContributions: [{
      app: 'crm_enterprise', group: 'group_pipeline',
      items: [{ id: 'nav_order', type: 'object', objectName: 'order', label: 'Orders', icon: 'truck' }],
    }],
  },
});
```

---

## Who sees or opens an app

- **Visibility, per audience.** `tabPermissions: { crm_enterprise: 'hidden' }`
  (key = app `name`) on a permission set takes the app off its holders' Home
  tiles, App Switcher and `app:launcher` block: `GET /api/v1/me/apps` drops it,
  `/api/v1/meta/app` still serves it and its URL still opens. Not an access
  gate. Held sets merge per app, highest wins: `hidden` < `default_off` <
  `visible` < `default_on`, so the set everyone holds carries no
  `tabPermissions` entry for it.
- **Access.** App `requiredPermissions: ['crm.access']` plus `systemPermissions:
  ['crm.access']` on the holders' permission set. Nobody else is served the app
  (by name: `403`), admins included until a set grants it.
- **Everyone.** App `hidden: true` keeps it off the App Switcher, still
  routable, permission-checked; the shell surfaces it (e.g. `account`) from
  the avatar menu.
- **First app, per position.** `tabPermissions` `'default_on'` on a set the
  position distributes: holders sign in to it, at any width, ahead of their
  last app, unless an app declares `isDefault: true`.

---

## Three Run Modes

The nav item's shape selects the mode:

| | Data mode (`type: 'object'`) | Bare slice (`type: 'object'` + `filters`) | Interface mode (`type: 'page'`) |
|:--|:--|:--|:--|
| What renders | ALL list views as switcher tabs | The URL-defined slice, no saved-view tabs | One curated page with its own list definition |
| Anchored to | Saved views | **The URL itself** (`/:objectName/data?filter[...]`) | Page config |
| User-created views | Allowed | "Save as view" exit only | Never |
| Quick filters | Auto-derived (or view `userFilters` — `dropdown` only) | Auto-derived + removable URL chips | Only what the author enabled |
| Visualization | Switchable (whitelist) | Switchable (URL filter state survives) | Locked unless whitelisted |

**Decision rule — default to data mode.** Generate ONLY objects + list views +
navigation pointing at objects. Escalate only on explicit signals:

- **`filters` slice** — the entry is a one-off / parameterized condition
  (dashboard drill-through, a shared URL). Don't
  author a view for it; a slice graduates to a named view only when it is
  curated and reused. Values support `{current_user_id}` / `{current_org_id}`.
  Not security: the surface shows what row-level permissions
  allow.
- **Interface page** — persona split ("sales reps see…", customer portal);
  capability narrowing ("users must not change views", "only filter by X");
  curation language (workspace / workbench).

Ambiguity resolves to **no page and no view**: a superfluous one is maintained
forever.

**The iron rule:** an interface page **IS the view definition**. It
binds an object (`interfaceConfig.source`) and carries its **own** `columns` /
`sort` / `filterBy`, plus presentation policy (`userFilters`,
`appearance.allowedVisualizations`, `userActions`).
`sourceView` (inherit from a named object view) is **deprecated**: still
honored as a fallback when the page defines no `columns`.

<!-- os:check -->
```typescript
import { definePage } from '@objectstack/spec/ui';

export const TaskWorkbenchPage = definePage({
  name: 'crm_task_workbench',
  label: 'Task Workbench',
  type: 'list',
  object: 'task',
  interfaceConfig: {
    source: 'task',
    columns: ['subject', 'status', 'due_date'],
    sort: [{ field: 'due_date', order: 'asc' }],
    filterBy: [{ field: 'status', operator: 'not_equals', value: 'done' }],
    userFilters: { element: 'dropdown', fields: [{ field: 'status' }] },
    appearance: { allowedVisualizations: ['grid'] },
    userActions: { sort: true, search: true, filter: false },
  },
});
```

---

## Record Presentation — surface, width & columns are auto-derived

An object's New / Edit / detail is built from its `fieldGroups`, never a `form` item:
you author no surface, overlay width or column count (bar a group's
record-page `columns` ceiling): the client's screen derives them.

- **Surface.** On a list the record's name opens the **page**, the
  hover icon the **drawer** ([Record Page](./record-page.md) §5–6). Create /
  edit opens in a **modal**, or the full page when the object declares `editMode: 'page'`.
- **Field width.** **Omit it** (`auto` sizes by widget type × current columns:
  textarea / rich-text / file take the row). Both keys work: `colSpan`
  (1–4) is clamped to the column count, grid-aligned at every width;
  `span: 'full'` is the form grid's full column count, but the
  renderer emits it at the widest tier only (a 3-column form: one cell of two
  in a modal).
- **Column count.** Not authored on those forms: the grid follows its **rendered
  width**, 1 column in a narrow drawer to 4 on a wide page. On a named or
  public form, per section: `columns: 2` (1–4; 1 on phones). The form page ignores a form's own `columns`.
- **`sections` come last.** New and Edit
  never read them ([Forms](./list-views.md#forms)); a named or
  public form and a page's `record:details` or form block do. The ladder:
  (1) **derive** — declare `fieldGroups`, author no `sections`;
  (2) **reference**, refused on public forms — a section names a declared group,
  `{ group: 'contact_info' }`,
  inheriting its members, label and presentation (restating a group's key is
  refused); (3) **enumerate** — `{ label, fields: [...] }` only for a
  named-customer requirement no group reference expresses (a cross-group
  combination, a wizard's steps, public forms), the reason in a comment.

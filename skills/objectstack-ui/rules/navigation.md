# App Navigation & Run Modes

Build an App with `App.create({...})` from
`@objectstack/spec/ui` and register under `defineStack({ apps: [...] })`.

⛔ **At most one App per package** (ADR-0019 D3 as amended):
`defineStack` refuses a second app in a `type: 'app'` and a
`type: 'module'` package alike. A suite (an app package plus its modules) may
surface more apps: each further app goes in a module of its own with the
objects it shows (gone when it is disabled), and the suite composes with
`composeStacks(stacks, { manifest: 'preserve' })`, which serves each app under
its own package id; a flat composition puts them under one and is refused.
Audiences sharing one product and its objects stay
`requiredPermissions`-gated groups **inside** one app.

Keys by type ([the ten](../SKILL.md#navigation-item-types); `label`, `icon`
on all but `separator`): `group` `expanded`, `children[]`; `object`
`objectName`, `viewName?`, `recordId?`, `filters?`; `dashboard`
`dashboardName`; `report` `reportName?`; `page` `pageName`; `url` `url`
(`http(s)://`, `mailto:` or an in-app path from a single `/`, as
`/apps/crm/lead`; another scheme, `//host`, `./x` or a template is refused),
`target?` (`'_blank'`: a new tab);
`action` `actionDef` (`{actionName, params?}`); `component` `componentRef`
(a colon-joined registry key, `metadata:resource`), `params?`; `doc` `book?` /
`doc?` (one required).
An `object` item's icon sits on its object's `color` tile.

> **`requiresObject` / `requiresService`** hide an item whose optional
> system object or kernel service is missing — never hard-code conditional UI.
> `AppContextSelector` ids (e.g. `{active_package}`) resolve in navigation
> `recordId` / `params` only: filters are not evaluated with the sidebar's
> selector state.

**A record only the server can name** (its id differs per organization): an
`object` item with `recordId: '{data}'` and its own `dataSource`, whose `path`
selects the id itself (`{data.id}` is no template). Never a `url` item over a
path that redirects there: each click reloads the console and the item is never
marked. The item is hidden until the read answers an id (while pending, refused,
failed or empty); it never opens the list instead.

<!-- os:check -->
```typescript
import { App } from '@objectstack/spec/ui';

export const CrmApp = App.create({
  name: 'crm_enterprise',
  label: 'Enterprise CRM',
  icon: 'briefcase',
  // defaultAgent: 'build', // only `ask` (the default: omit) or `build` binds (ADR-0063 §2) — objectstack-ai
  branding: {
    primaryColor: '#4169E1',
    logo: '/assets/crm-logo.png',
    favicon: '/assets/crm-favicon.ico',
  },
  navigation: [
    {
      id: 'group_sales', type: 'group', label: 'Sales', icon: 'chart-line',
      expanded: true,
      children: [
        { id: 'nav_lead', type: 'object', objectName: 'lead', label: 'Leads', icon: 'user-plus' },
        { id: 'nav_pipeline', type: 'object', objectName: 'opportunity', viewName: 'pipeline_kanban', label: 'Sales Pipeline', icon: 'columns-3' },
        { id: 'nav_my_open', type: 'object', objectName: 'opportunity', filters: { owner_id: '{current_user_id}', status: 'open' }, label: 'My Open Deals', icon: 'user-check' },
        { id: 'nav_our_company', type: 'object', objectName: 'account', recordId: '{data}', label: 'Our Company', icon: 'building-2',
          dataSource: { provider: 'api', read: { url: '/api/v1/data/account?is_own_company=true&top=1' }, path: 'records.0.id' } },
        { id: 'nav_dash', type: 'dashboard', dashboardName: 'crm_sales_dashboard', label: 'Sales Dashboard', icon: 'chart-bar' },
        // No `reportName`: the app's report index; the console adds none:
        { id: 'nav_reports', type: 'report', label: 'Reports', icon: 'library' },
      ],
    },
    {
      id: 'group_approvals', type: 'group', label: 'Approvals', icon: 'check-circle',
      children: [
        // The inbox, gated on the approvals service. Not `requiresObject`:
        // the object read answers 404 to approvers until a request involves them.
        { id: 'nav_approvals', type: 'component', componentRef: 'approvals:inbox', label: 'Approvals', icon: 'inbox', requiresService: 'approvals' },
      ],
    },
  ],
});
```

---

## Who sees or opens an app

- **Visibility, per audience.** `tabPermissions: { crm_enterprise: 'hidden' }`
  (key = app `name`) on a permission set takes the app off its holders' Home
  tiles, App Switcher and `app:launcher` block: `GET /api/v1/me/apps` drops it,
  `/api/v1/meta/app` still serves it and its URL still opens. Not an access
  gate. Held sets merge per app, highest wins: `hidden` < `default_off` <
  `visible` < `default_on`, so the set everyone holds must carry no
  `tabPermissions` entry for it.
- **Access.** App `requiredPermissions: ['crm.access']` plus `systemPermissions:
  ['crm.access']` on the holders' permission set. Nobody else is served the app
  (by name: `403`), admins included until a set grants them the capability.
- **Everyone.** App `hidden: true` keeps it off the App Switcher, still
  routable and permission-checked; the shell surfaces it (e.g. `account`) from
  the avatar menu.
- **First app, per position.** `tabPermissions` `'default_on'` on a set the
  position distributes: holders sign in to it, at any width, ahead of their
  last app, unless an app declares `isDefault: true`.

---

## Three Run Modes: Object Nav vs Filters Slice vs Interface Pages (ADR-0047 / objectui ADR-0055)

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
  (dashboard drill-through, "assigned to me" link, a shared URL). Don't
  author a view for it; a slice graduates to a named view only when it is
  curated and reused. Values support `{current_user_id}` / `{current_org_id}`.
  Not security: the surface shows what row-level permissions
  allow.
- **Interface page** — persona split ("sales reps see…", customer portal);
  capability narrowing ("users must not change views", "only filter by X");
  curation language (workspace / workbench).

Ambiguity resolves to **no page and no view**: a superfluous one is a duplicate
maintained forever.

> Rule: prefer the object's default view over a pinned `viewName`, and a named
> view over a page; a page is only for composition a single object view cannot
> express. Every target appears exactly once.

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
    appearance: { allowedVisualizations: ['grid'] },  // locked
    userActions: { sort: true, search: true, filter: false },
  },
});
```

---

## Record Presentation — surface, width & columns are auto-derived

An object's New / Edit / detail is built from its `fieldGroups`, never a `form` item:
you do **not** author its surface, overlay width or column count (bar a group's
record-page `columns` ceiling), all derived from the client's screen.

- **Surface.** On an object's list the record's name opens the **page**, the
  hover icon beside it the **drawer** ([Record Page](./record-page.md) §5–6). Create /
  edit opens in a **modal**, or the full-page route when the object declares `editMode: 'page'`.
- **Field width.** **Omit it** (`auto` sizes by widget type × current columns —
  textarea / rich-text / file take the row). Both keys are valid: `colSpan`
  (1–4) is clamped to the current column count, grid-aligned at every width;
  `span: 'full'` resolves to the form grid's full column count, but the shipped
  renderer emits it at the widest tier only (a 3-column form: one cell of two
  in a modal).
- **Column count.** On those forms, not authored: the grid follows its **real
  rendered width**, 1 column in a narrow drawer to 4 on a wide page. On a named or
  public form, per section: `columns: 2` (1–4; 1 on phones). A form's own `columns` is not read by the form page.
- **`sections` are the escape hatch — reach for them last.** New and Edit
  never read them ([Forms](./list-views.md#forms)); a named or
  public form and a page's `record:details` or form block do. The ladder:
  (1) **derive** — declare `fieldGroups`, author no `sections`;
  (2) **reference**, refused on public forms — a section names a declared group,
  `{ group: 'contact_info' }`,
  inheriting its members, label and presentation (restating a group's key is
  refused); (3) **enumerate** — `{ label, fields: [...] }` only for a
  named-customer requirement a group reference cannot express (a cross-group
  combination, a wizard's steps, public forms), with the reason in a comment.

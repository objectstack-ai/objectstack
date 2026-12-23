# Pages & Docs

- [Pages — Lightning-Style Page Layouts](#pages--lightning-style-page-layouts) · [Page Types](#page-types) · [Templates & Regions](#templates--regions)
- [Component Catalogue](#component-catalogue-selection) · [API `dataSource`](#api-datasource) · [Print pages](#print-pages)
- [AI-authored source pages](#ai-authored-source-pages--kindhtml-and-kindreact-adr-00800081) · [Styling a page](#styling-a-page-adr-0065--responsivestyles-not-classname)
- [Docs — Package Documentation](#docs--package-documentation-adr-0046) · [Authoring rules](#authoring-rules-each-enforced-by-os-build)
- [Routing model](#routing-model--platform-level-viewer-opt-in-entry) · [Inline metadata views](#inline-metadata-views--the-metadata-fence-adr-0051) · [Example](#example)

## Pages — Lightning-Style Page Layouts

A **Page** is a layout of **regions** populated with **components**.

Register under `defineStack({ pages: [...] })`.

### Page Types

`PageTypeSchema` has exactly **five** values (ADR-0049 enforce-or-remove):

| `type` | Purpose |
|:----------|:--------|
| `record` | Component-based record layout with regions (overrides the default record detail) |
| `home` | Column page; not a landing (`isDefault` refused): an app opens on its first navigation item |
| `app` | Column page |
| `utility` | Column page for a tool (notes, a dialer); no docked shell slot |
| `list` | Record list/grid interface page — configured via `interfaceConfig` |

There is **no** `record_detail`, `app_launcher` or `utility_bar` type, and
grid/kanban/calendar/gallery/timeline are *visualizations* of a `list` page
(`interfaceConfig.appearance.allowedVisualizations`), not page types. Column
pages are 720px wide, 960px with a table.

### Templates & Regions

`template` is `default` (regions `header`, `sidebar`, `main`, `aside`, `footer`),
`header-sidebar-main` (`header`, `sidebar`, `main`), `three-column` (the same
five) or `dashboard` (`header`, `footer`; other regions are grid cells);
`full-width` is retired (a second name for `default`). On a `kind: 'full'` page a region
the template does not place, or a second one for a filled slot, is refused at
its `name` — the left column is `sidebar`, the right `aside`.
A `slotted` record page has no `tabs` slot — see [Record Page](./record-page.md).

### Component Catalogue (selection)

| `type` | Use |
|:---------------------|:----|
| `page:header` | `title` / `subtitle` templates + `actions` (ids of the bound object's actions, never action nodes) or `placedActions: true` (all placed, read live) |
| `page:card` | Bordered/un-bordered card with `children: Component[]` (plus an optional `footer: Component[]` slot) |
| `flex` | Generic styleable box (`properties.children`) — the workhorse for custom layout; style via `responsiveStyles` |
| `element:text` | Text node — `properties.content`; style via `responsiveStyles` |
| `element:button` | Button — `properties.label` + `variant`/`size` + optional `action`; an `api` / `script` / `flow` one may add `onSuccess: { navigate }` reading `${result.*}` ([Actions](./actions.md#examples)) |
| `record:highlights` | Highlights strip of key fields (`properties.fields`) |
| `record:path` | Stage progress bar — `statusField` + `stages: [{ value, label }]` |
| `record:related_list` | Related-list (child records via lookup) |
| `nav:menu` | Quick-create / nav menu bound to current context |
| `object-metric` | Single KPI widget (count/sum/avg); trend colour = `polarity`, see [compareTo](dashboards.md#period-over-period--compareto) |
| `object-chart` | Embedded chart |
| `badge` | Status chip: `label` + `tone` (`neutral`/`info`/`success`/`warning`/`danger`) |
| `alert` | Callout: `title`, `description`, `severity` (`info`/`warning`/`error`/`success`); not `variant` |
| `row-table` | `rows` of a `dataSource`; a column's `format: 'badge'` + `tones: { active: 'success' }` chips each value (unnamed = `neutral`; `enum` = labels) |

> **Variable substitution** — `{first_name}`, `{current_user.first_name}`,
> `{current_quarter_start}` etc. resolve from the page's `variables` block,
> the bound record, and the runtime context. Declare `variables: [...]` at
> the page root for any non-record value; relative-date placeholders:
> objectstack-query → `rules/filters.md`.

### API `dataSource`

An element's `dataSource: { provider: 'api', read: { url }, path?, face? }` reads
one same-origin endpoint (`GET` only, no credentials). `path` picks the part of
the answer that becomes `data` (`'data'` of `{ success, data }`; omitted: all
of it), read by its `${data.x}` holes and `visibleWhen`. While the read is
loading, refused or failed the element draws its `face`, before `visibleWhen` is
decided: `'panel'` (or omitted) a loading block / error panel; `'quiet'` an
inline muted dash (—), the failure kept as hover title and screen-reader text. A
quiet `stat` keeps its label and hint (one holding a `${…}` hole is left out
until the read answers, for good if it fails) and draws only its value as the
dash; any other block is replaced whole.

```typescript
{ type: 'stat', dataSource: { provider: 'api', read: { url: '/api/v1/seats' }, path: 'data', face: 'quiet' },
  properties: { label: 'Seats used', value: '${data.used}' } }
```

### Print pages

An invoice, delivery order, letter or report is an ordinary page with a
**`print`** declaration — no template type; the page's own blocks are
the document. Only a `kind: 'full'` page of `type: 'record'`, `'home'` or
`'app'` with its blocks in `regions` may declare it: the parse refuses `print`
on a `list` page (its switch is `interfaceConfig.allowPrinting`), a `utility`
page and a `slotted` / `html` / `react` page.

`print` keys, each mapped to print CSS: `paperSize` (`'A4'` default, `'A5'`,
`'Letter'`, `'Legal'`) and `orientation` (`'portrait'` default, `'landscape'`);
`margins: { top, right, bottom, left }` in **millimetres**; `repeatHeader` /
`repeatFooter` repeat the page's own `header` / `footer` region on every sheet
(refused without that region; off = printed once); `pageNumbers` prints sheet
number and count; the page-break hints `repeatTableHeaders` (default on)
and `avoidBreakInside` (keep each block whole when it fits one sheet).
Where sections may break between sheets, author one `record:details` block
per section: a multi-section block moves to the next sheet whole.

Every block, at any depth, must draw all it declares, the same at any
width: the containers `page:section` / `page:card` /
`page:footer`, the field blocks `record:details` / `record:highlights`, the
all-lines child table `record:line_items`, `element:text` / `element:image` /
`element:divider` / `element:definition-list` / `element:repeater`, and the
single values `element:number` / `object-metric`. `os validate` / `os build`
and the page save door refuse any other block (`print-page-block-unprintable`)
with its reason: it **draws a window of its rows** (`record:related_list`,
`object-grid` — use `record:line_items`), it **lays itself out to the screen**
(`page:header`, sidebars, kanban / calendar / gantt / map), it has **nothing
to print** (`record:path`, tabs, buttons, inputs, forms — values print through
`record:details`), or it is **outside the vocabulary** (`flex`, `object-chart`,
a plugin widget).

List export has no `'pdf'`; a list prints as shown via the view's
`allowPrinting`.

<!-- os:check -->
```typescript
import { definePage } from '@objectstack/spec/ui';

export const InvoicePrintPage = definePage({
  name: 'crm_invoice_print', label: 'Invoice', type: 'record', object: 'invoice',
  print: { paperSize: 'A4', margins: { top: 15, right: 12, bottom: 15, left: 12 },
    repeatHeader: true, repeatFooter: true, pageNumbers: true },
  regions: [
    { name: 'header', components: [
      { type: 'element:text', properties: { content: 'ACME Ltd' } },
    ] },
    { name: 'main', components: [
      { type: 'record:details' },
      { type: 'record:line_items', properties: { childObject: 'invoice_line', relationshipField: 'invoice',
          columns: [{ name: 'product' }, { name: 'quantity' }, { name: 'unit_price' }, { name: 'amount' }] } },
    ] },
    { name: 'footer', components: [
      { type: 'element:text', properties: { content: 'Due within 30 days.' } },
    ] },
  ],
});
```

### AI-authored *source* pages — `kind:'html'` and `kind:'react'` (ADR-0080/0081)

A page's whole body can instead be a *source string* in `source`; `kind` picks
the authoring tier:

| `kind` | Author writes | JS runs? | Use when |
|:--|:--|:--|:--|
| `full` / `slotted` | structured `regions` / `slots` (no `source`) | — | record/detail/home layouts from the component catalogue |
| `html` | constrained JSX = registered components + safe native HTML, **parsed, never executed** | no | free-form layout / landing / dashboard that *composes* blocks — no interactivity |
| `react` | **real React** (hooks, `.map`, `onClick`, expressions) | yes (main React tree) | interactive business UIs — master/detail, wizards, state-driven filters |

In both source tiers `source` is the truth; `regions` is ignored. A
`kind:'html'`/`'react'` page with no `source` fails the build (ADR-0078).
`kind:'jsx'` is retired: the parse refuses it and names `kind:'html'`.
On a column `type` (`home`/`app`/`utility`; unset = `record`) the frame draws the `label`
as the one `<h1>` above the source (ADR-0167): the source's headings start at `<h2>`.

#### `kind:'html'` — constrained JSX, parsed (safe by construction)

Tags are the **registered components** (bare names: `<flex>`, `<grid>`, `<card>`,
`<object-grid>`, `<object-form>`, `<object-metric>`, …) **plus the safe native HTML
set** (`<h1>`–`<h6>`, `<p>`, `<a>`, `<ul>/<ol>/<li>`, `<img>`, `<blockquote>`, `<strong>`,
…). Props come from each component's registry `inputs` (e.g. `<text content=…>`,
`<badge label=…>`). **No JavaScript**: no `onClick`, `{expr}` logic or `.map()`. `os build` parses the source and fails
on unknown tags / missing required props / forbidden constructs (event handlers,
`dangerouslySetInnerHTML`).

<!-- os:check -->
```typescript
import { definePage } from '@objectstack/spec/ui';

export const ReleaseNotesPage = definePage({
  name: 'crm_release_notes', label: 'Release Notes', type: 'home', kind: 'html',
  source: `
<flex direction="col" gap={6}>
  <h2 style={{"fontSize":"var(--font-size-base)","fontWeight":600}}>This week</h2>
  <object-metric objectName="ticket" aggregate={{"function":"count"}} label="Open tickets" />
</flex>`,
});
```

#### `kind:'react'` — real React, executed (trusted tier)

The source runs at render; its injected scope is
**closure variables (NOT props)**:

- `React` — hooks (`React.useState`, `React.useEffect`, …)
- `useAdapter()` — live data: `adapter.find('obj', {…})` / `.findOne` / `.create` / `.update`
- `useDataInvalidation('obj')` — a change nonce (a number): name it in the
  deps of the effect that reads through `useAdapter`, so a page action elsewhere that writes
  `obj` re-runs that read in place
- the public **data blocks as PascalCase components** — `<ObjectForm>`, `<ListView>`,
  `<ObjectMetric>`, `<ObjectChart>`, `<ObjectKanban>`, … — every non-container
  public block gets one, beyond the core set the contract below documents;
  `<Block type="…" …/>` is the escape hatch for any other registered type.
  **Not the `record:*` family** (`<RecordDetails>`, `<RecordRelatedList>`, `<RecordPath>`,
  …): they read a **record page**'s context, which a react page never mounts, so
  `os validate` rejects them (`react-block-needs-record-context`), by tag or
  `<Block type="record:…">`. Use `<ListView data={{ provider: 'object', object:
  '<child>' }} filters={['<lookup>', '=', parentId]}>` for a related list,
  `<ObjectForm mode="view" recordId={…}>` for a field panel, plain JSX over
  `useAdapter().findOne` for a highlights strip or a stage bar — or author `type:'record'`
- `data` / `variables` / `page`

> **Do not guess props — read the contract.** Each injected block's full prop set
> (name, type, `data`/`controlled`/`callback` kind, required, description) is the
> **[React-tier component contract](../references/react-blocks.md)**, generated from
> the block→schema index in `@objectstack/spec`.
> `data` props come from the spec schemas (FormView,
> ListView, Chart, …) the server validates;
> `binding`/`controlled`/`callback` are the React overlay.

Master/detail (click a row → edit it → save refreshes the list):

<!-- os:check -->
```tsx
import { definePage } from '@objectstack/spec/ui';

export const CrmWorkbenchPage = definePage({
  name: 'crm_workbench', label: 'CRM Workbench', type: 'home', kind: 'react',
  source: `
function Page() {
  const [sel, setSel] = React.useState(null);
  const [reload, setReload] = React.useState(0);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: 24, padding: 32, alignItems: 'start' }}>
      <ListView key={reload} data={{ provider: 'object', object: 'project' }}
        fields={['name','status','owner']} navigation={{ mode: 'none' }}
        onRowClick={(r) => setSel(r)} />
      {sel
        ? <ObjectForm objectName="project" mode="edit" recordId={sel.id}
            onSuccess={() => { setSel(null); setReload((k) => k + 1); }} />
        : <p style={{ color: 'hsl(var(--muted-foreground))' }}>Select a project to edit.</p>}
    </div>
  );
}`,
});
```

**Safety / availability.** A `kind:'react'` source is code every viewer runs, so it is gated
by the host capability `react-pages` — **OFF by default**. A deployment that trusts its authors turns it on server-side
with `OS_PAGE_REACT_ENABLED=true`; while off, the page shows a "disabled" notice.
`os build` does NOT lint react source — errors surface
at render behind an error boundary, so always test one in the browser.

### Styling a page (ADR-0065) — `responsiveStyles`, NOT `className`

Style a metadata-authored block with a **`responsiveStyles`** object — a
per-breakpoint map of CSS properties, compiled per styled node to
**id-scoped CSS** at render. **Do NOT put Tailwind classes in `className`**:
Tailwind is compiled over the renderer's source, never your metadata, so
`grid-cols-7` silently does nothing.

Rules:
- **`responsiveStyles` and `id` are top-level** envelope fields; **child nodes go
  in `properties.children`** (the renderer hoists `properties` to schema level).
- Every styled node **needs a stable `id`**.
- **Values should be design tokens**: spacing `var(--space-1..12)`,
  radius `var(--radius)` / `var(--radius-xl)`, shadow `var(--shadow-sm|md|lg)`,
  colors `var(--surface)` / `var(--surface-sunken)` / `var(--text-strong)` /
  `var(--text-muted)` / `var(--brand)` / `var(--brand-foreground)` /
  `var(--hairline)`, or `hsl(var(--primary))` etc. (theme tokens track light/dark).
- **Font sizes are the scale** `var(--font-size-3xl|2xl|base|sm|xs|2xs)` (30/24/16/14/12/11px);
  a status colour is `hsl(var(--TONE-subtle))` / `-subtle-foreground`, never a hex.
- **Responsive lives in the breakpoint maps** — `large` (base, desktop-first),
  then `medium` / `small` / `xsmall` as `max-width` overrides. **Never** author
  `md:`-style variant classes.
- **Compose from generic styleable blocks** — `flex`, `element:text`,
  `element:button` — and style each block's root. (`page:card` etc. are fine for
  structure but style what you control.)

<!-- os:check -->
```typescript
import type { PageComponent } from '@objectstack/spec/ui';

const card: PageComponent = {
  id: 'plan_solo', type: 'flex',
  responsiveStyles: {
    large: {
      display: 'flex', flexDirection: 'column', gap: 'var(--space-4)',
      padding: 'var(--space-6)', borderRadius: 'var(--radius-xl)',
      backgroundColor: 'var(--surface)', border: '1px solid hsl(var(--primary))',
      boxShadow: '0 0 0 3px hsl(var(--primary) / 0.25), var(--shadow-lg)',
    },
    small: { padding: 'var(--space-4)', gap: 'var(--space-3)' },
  },
  properties: {
    children: [
      { id: 'plan_solo_price', type: 'element:text',
        responsiveStyles: { large: { fontSize: 'var(--font-size-3xl)', fontWeight: '700', color: 'var(--text-strong)' }, small: { fontSize: 'var(--font-size-2xl)' } },
        properties: { content: '$29' } },
      { id: 'cta_solo', type: 'element:button',
        responsiveStyles: { large: { marginTop: 'auto', width: '100%' } },  // pin CTA to card bottom
        properties: { label: 'Upgrade', variant: 'primary', size: 'large' } },
    ],
  },
};
```

**In the source tiers (`kind:'html'` / `kind:'react'`) the same rule holds — no
Tailwind `className` — but the primitive differs:**

- **`kind:'html'`** — lay out with the components' structured props
  (`<flex direction="col" gap={6}>`, `<grid columns={4}>`) and add CSS with a **`style`
  object written as JSON**: `style={{"padding":"var(--space-6)"}}`.
  A JS-style object (`{{padding: 40}}`) is a deferred expression and will NOT apply.
- **`kind:'react'`** — style with an ordinary inline
  **`style={{}}`** object using `hsl(var(--token))` theme colors:
  `color: 'hsl(var(--foreground))'`, `background: 'hsl(var(--card))'`,
  `border: '1px solid hsl(var(--border))'`, `borderRadius: 'var(--radius)'`. Tokens
  are HSL **triplets**, so always wrap them: `hsl(var(--card))`, never bare
  `var(--card)`; a translucent scrim is `hsl(0 0% 0% / 0.5)`. For a **drawer/modal**,
  render `<ObjectForm formType="drawer"|"modal" open onOpenChange={…}>` — it ships a
  pre-styled Sheet/Dialog with backdrop + animation (`open`/`onOpenChange` are
  read by the component at runtime; they sit outside the contract's `data` prop
  tables); never hand-roll a `fixed inset-0` overlay (its utility classes won't
  compile: unstyled boxes, no backdrop).

---

## Docs — Package Documentation (ADR-0046)

A **Doc** is a page of package documentation shipped *as metadata*. Author
plain Markdown in a flat `src/docs/` directory; `os build`
compiles each `*.md` into a `doc` item that travels inside the package
artifact and renders in the console at `/docs/<name>`. Docs are also the
grounding the AI assistant reads about a package.

### Authoring rules (each enforced by `os build`)

1. **Flat directory.** Every `.md` lives directly in `src/docs/`;
   subdirectories are a build error: a reference resolves by basename,
   never by path.
2. **Namespace-prefixed filename.** The filename stem becomes the doc
   `name` (`^[a-z][a-z0-9_]*$`) and must start with the package namespace
   (`crm_…`). `os build` refuses a bare `user_guide`
   (`docs/namespace-prefix`).
3. **Title** resolves: frontmatter `title:` → first `#` heading → `name`.
   Optional frontmatter `description:` is a one-line summary the docs portal
   shows under the title — add it on index/overview docs.
4. **Pure Markdown.** CommonMark + GFM only, plus heading anchors, fenced
   code highlighting, and GitHub alerts (`> [!NOTE]`, `> [!WARNING]`, …).
   **MDX and image references are rejected at build time**: no authored
   code crosses the trust boundary, and images await a content-addressed
   asset service.
5. **Cross-references** use plain relative links — `[overview](./crm_index.md)`.
   The console rewrites `*.md` → `/docs/<target>` (anchors preserved);
   broken same-package links fail the build.

**Write business concepts, not machine inventories.** A hand-copied table of
objects, fields or components drifts from the self-describing
metadata, the one source. A doc answers *what is this, what business problem
does it solve, how do I use it*. Boundary: a fact the reader sees on screen
(the view list in an app's navigation) is documentable; the semantic layer
behind the screen is not.

### Routing model — platform-level viewer, opt-in entry

A bare `/docs/<name>` link opens the doc of the one enabled package that
ships the name. When two or more do, the read is refused
(`409 RESOURCE_CONFLICT`) and the console asks the reader to choose a
package, unless the environment has its own doc of that name, which then
opens. `/apps/<packageId>/docs/<name>` opens one package's doc however
many ship the name, if the package has an app the reader can open.

To surface a doc inside an app, add a `doc` navigation item (a `url` item is
for an external or custom URL): `doc: '<name>'` opens that page,
`book: '<book>'` opens the book at its first readable page (both: that page
in that book). It inherits the docs audience gate, and `os build` refuses a
target the package lacks (`docs/nav-target`):

<!-- os:check -->
```typescript
import type { NavigationItem } from '@objectstack/spec/ui';

const navigation: NavigationItem[] = [
  { id: 'nav_help', type: 'doc', doc: 'crm_user_guide',
    label: 'User Guide', icon: 'book-open' },
];
```

> **Live instances** (a dashboard, a report, a record table): **don't
> embed**, link by URL.

### Inline metadata views — the `metadata` fence (ADR-0051)

A `metadata` fenced block embeds a **live, read-only** view of one metadata
item, resolved from the *current* metadata at render time. The body is flat
`key: value`
**data, not code**, so it stays inside the §3.4 trust boundary.

| `type` | renders | required | optional |
|:--|:--|:--|:--|
| `state_machine` | a record's lifecycle transition graph (from a `state_machine` validation rule) | `object` + `name` (the rule) | `detail`, `mode` |
| `flow` | a flow's steps; `detail: business` (default) folds purely technical nodes | `name` | `detail` (`business`\|`technical`), `mode` |
| `permission` | a permission set's object-level C/R/U/D matrix | `name` | `mode` |

````md
```metadata
type: state_machine
object: crm_task
name: crm_task_status_flow
```
````

`os build` lints every fence: `type` must be one of the three (typo →
did-you-mean), `name` is required, `state_machine` also needs `object`, and
the referenced object-rule / flow / permission set **must exist in this
package or in a package of the same artifact that it declares in
`manifest.dependencies`** (direct only; one-way) — anything else fails the
build. At render time a missing or forbidden
reference draws a placeholder.

Embedding an `object` (data model) or an arbitrary SDUI
component is **not** supported. **`permission` caveat:** the matrix is not
yet projected to the reader's own permissions (ADR-0051 P3) — do not place a
`permission` embed in a doc reachable by less-privileged or anonymous
readers until that lands.

### Example

```md
---
title: CRM Overview
description: Accounts, contacts, and opportunities — start here.
---

# CRM

Manages accounts, contacts, and opportunities.

> [!TIP]
> New here? Start with the [user guide](./crm_user_guide.md).
```

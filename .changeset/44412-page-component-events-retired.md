---
"@objectstack/spec": minor
---

feat(spec)!: a page component no longer declares `events`

Clause-②: no (narrowing)

Metadata-protocol: narrowed

<!-- adr-0087: registered page-component-events-removed, page-component-events-retired -->

**BREAKING** accept-set narrowing on the page component (`@objectstack/spec`), ADR-0049 enforce-or-remove.

`events` was an open map from an event name to an action expression, such as `events: { onClick: "navigate_to('deal_detail', { id: $event.id })" }`. No block the platform ships reads it: a page with a handler on one of them saved, published and did nothing on a click.

- **FROM → TO.** `{ type, properties, events: { onClick: … } }` on a page component (a region's `components[]`, a page `slots` entry) → the same component without `events`, and the click written on a block that takes one:
  - on a chart (`object-chart`), `drillDown: {}` in its `properties` opens the records behind a point;
  - on a record page, an action declared on the object and named in `actionNames` of a `record:quick_actions` block;
  - to go to another page, a link in an `element:text` (`[Orders](/apps/sales/page/orders)`) or an `element:button` whose `action` is `{ type: 'url', target: '/apps/sales/page/orders' }`.
- **If you registered your own widget.** A widget your project or a package registers, and that reads `events` from its component, stops receiving that value on every page, stored pages included. If the widget is registered under a type of its own, write `properties: { events: … }` instead of `events: …` on its component, and it receives the same value. Check your registered widget types before you upgrade an environment with stored pages, and before `os migrate meta --write`.
- **The one-line fix.** Delete `events`, or move it into `properties` for a widget registered under a type of its own. `os migrate meta --from 19.0` lists the edits for existing sources, and `--write` deletes the key. A stored page is converted when it is read (the `page-component-events-removed` conversion), so a page saved with the key keeps opening, and every block the platform ships looks and behaves as before.
- **What the parse says.** "`page.components[].events` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — no block the platform ships reads it, so a handler written on one was saved and did nothing on the page. …", at `definePage`, `defineStack`, `os validate`, `os build` and a metadata save, on a region's or a slot's component. TypeScript rejects the key at the authoring site. A block with a props schema already refused `events` inside its `properties`; it is no longer told to move the key up to the component.
- **Not covered.** A component nested in a container's `properties` (the children of a `page:card` or a `page:tabs` item) is not judged against the component shape at any of these doors, for this key or for any other unknown one. There the conversion deletes `events` only when it is a map of `on…` handlers. A value of another shape stays, whoever wrote it: a list a widget takes as its own input, and also a `{ click: "open()" }` or an empty map written on a block that never read it. No command lists those, so look for `events` on nested components by hand. A block without a props schema, `object-chart` among them, does not refuse `events` inside its `properties` either.
- **Unchanged.** Every other key of a page component. The `events` list of a hook and of a validation rule is another key and stays.

The retirement kit: the `retiredKey()` tombstone on `PageComponentSchema`; the D2 conversion `page-component-events-removed` (protocol 19, retired from the load path, reaching region components, slots and components nested in containers); the `RETIRED_KEYS_BY_MAJOR[19]` row `ui/PageComponent:events`; the D3 entry `page-component-events-retired`.

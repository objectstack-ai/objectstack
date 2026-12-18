---
'@objectstack/spec': minor
---

fix(spec)!: a dashboard that declares two widgets under the same `id` is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered ui-dashboard-widget-duplicate-id-refused -->

`DashboardWidgetSchema.id` was described as the unique widget identifier, but only its snake_case shape was checked. Two widgets of one dashboard under the same `id` parsed, and the dashboard save and publish door answered 200 for both. Every reader that names a widget by its id then met two widgets behind one name: a global filter's `targetWidgets`, the translation keys of a widget's title and description (`dashboards.NAME.widgets.ID.title`), the packaged-part lookup that pairs a customised widget with the one it overrides, the dashboard grid and the designer's selection.

`DashboardSchema` now refuses the pair at every door that parses a dashboard: `defineStack`, `os validate`, `os build` and the dashboard save and publish door (`422 INVALID_METADATA`). The refusal is one `custom` issue per repeated id, at the second declaration's `id` (`widgets[1].id`), naming the id and every index. The rule is attached to the `widgets` array, so a mirror that takes `DashboardSchema.shape.widgets` by reference keeps it. Two dashboards may still use the same widget id.

No conversion: which widget keeps the id, and which references meant the other one, only the author knows.

Fix: give all but one of the colliding widgets an id of their own, and update every global filter `targetWidgets` entry and every translation key that means a renamed one; or delete the copy.

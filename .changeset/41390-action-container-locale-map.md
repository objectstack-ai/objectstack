---
'@objectstack/spec': minor
---

feat(spec): an `action:menu` / `action:group` member takes an inline locale map for its texts, as an `element:button` action does

Clause-②: yes (widening)
Metadata-protocol: added

A member of `action:menu` or `action:group` now accepts an inline locale map (`{ en: 'Leave organization', 'zh-CN': '离开此组织' }`) on `label` and `description`, and on `confirmText`, `successMessage` and `errorMessage` beside their template string and envelope. A member also declares `disabledReason`, the reason its greyed item shows while `disabled` holds: a string or a locale map, a blank one refused, the slot a registered action's `disabledReason` uses (`actionDisabledReason`, now exported from `@objectstack/spec/ui`). The menu's and the group's own trigger `label` take a locale map too. Every string that parsed before still parses the same way, and a value that is neither a string nor a map is refused at its own key.

The metadata authoring lint's unknown-key walk now reads a union with a record member (the copy slot: a template envelope, a blank string and a locale map) as open, so `validateComponentProps` (`os validate`, the page save) no longer reports each locale tag of a map the parse keeps as an undeclared prop. This also clears that false refusal on an `element:button` inline action's `confirmText` / `successMessage` / `description` map.

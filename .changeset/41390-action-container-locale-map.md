---
'@objectstack/spec': minor
'@objectstack/lint': minor
---

feat(spec): an `action:menu` / `action:group` member takes an inline locale map for its texts, as an `element:button` action does

Clause-②: yes (widening)
Metadata-protocol: semantic

A member of `action:menu` or `action:group` now accepts an inline locale map (`{ en: 'Leave organization', 'zh-CN': '离开此组织' }`) on `label` and `description`, and on `confirmText`, `successMessage` and `errorMessage` beside their template string and envelope. A member also declares `disabledReason`, the reason its greyed item shows while `disabled` holds: a string or a locale map, a blank one refused, the slot a registered action's `disabledReason` uses. The menu's and the group's own trigger `label` take a locale map too. Every string that parsed before still parses the same way, and a value that is neither a string nor a map is refused at its own key.

A changed meaning, which is why this is declared `semantic`: a member's plain string used to be drawn as written, and a named member now reads the translation bundle first. On upgrade, a page menu or group member whose `name` matches a translated action (`globalActions.NAME`, or `objects.OBJECT._actions.NAME` when the member declares `objectName`) draws the bundle's `label`, and its `confirmText`, `successMessage` and `disabledReason` where the member declares them. To keep the authored text, rename the member or remove the bundle entry.

`objectstack validate`, `compile` and the publish gate judge every value of a member's `confirmText`, `successMessage` and `errorMessage` map as the template sentence it is, as they do for an `element:button` inline action: a `${…}` token, a bad hole or a blank value is refused at its locale.

The metadata authoring lint's unknown-key walk no longer reports the locale tags of a map in a copy slot (a union of a template envelope, a string and a locale map) as undeclared keys, at `os validate`, `defineStack` and the page save: the parse keeps them. This also clears that false finding on a registered action's and an `element:button` inline action's `confirmText`, `successMessage` and `description` map. An envelope with an extra key is still reported.

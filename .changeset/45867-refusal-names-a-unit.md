---
"@objectstack/formula": minor
"@objectstack/lint": minor
"@objectstack/runtime": minor
---

A declared refusal can name a unit of measure: `{{ units | unit }}`

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up owed — content/docs/automation/hooks.mdx, content/docs/automation/hook-bodies.mdx, content/docs/ui/actions.mdx, skills/objectstack-ui/rules/actions.md

A hook or an action that refuses a unit could only print its code, so the user read "Choose one of
these: H87, KGM" while every screen shows "piece" and "kilogram". The sentence of a `refusals` entry,
and its translations, may now write the `unit` formatter over a param that holds one code or a list
of codes:

```ts
refusals: {
  UNIT_NOT_ON_ITEM: {
    message: '{{ unit | unit }} is not a unit of this item. Choose one of these: {{ units | unit }}.',
    params: ['unit', 'units'],
  },
},
```

- A standard unit takes the platform's name in the caller's language. The organization's own unit
  takes its label from `sys_unit`. A list is joined with commas.
- The label is read with the caller's own access. A caller who may not read the unit reads its code,
  and so does a unit that is retired or not registered, and a write that no user made.
- `unit` takes no argument, and it is only for `refusals`. `os validate`, `compile` and the publish
  gate refuse it in `texts`, in email templates and in every other template.

A sentence that does not use the formatter reads as before, and no unit is read for it.

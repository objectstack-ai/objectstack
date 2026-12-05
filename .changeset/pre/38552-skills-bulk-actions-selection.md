---
'@objectstack/skills': patch
---

docs(skills): the objectstack-ui actions rule teaches a bulk action placed at `selection`, in place of a list view's retired `bulkActions` list

Clause-②: no
Metadata-protocol: none

Protocol 19 retired a list view's `bulkActions` list: an action that acts on many records declares `'selection'` in its own `locations`, and the object's `actionLayout.selection` orders the selection bar. The published skills still taught the retired key, which parse and `tsc` refuse. Text only: no schema, rule or runtime behaviour changes here.

`skills/objectstack-ui/rules/actions.md`:

- The location table gains the `selection` row: many records, one run per ticked row, on the selection bar of every grid view of the object. The line under the table that names what replaced each retired word now also names a view's `bulkActions` (`selection`).
- The `actionLayout` paragraph names the third arm: `selection` takes the actions placed at `selection`, with the same `pinned` / `more` parts as the other two.
- The opening paragraph's `action-no-placement` sentence lists the two ways a view still places an action by name, `rowActions` and `bulkActionDefs`.
- The bulk bullet says an action that writes each selected row is placed at `selection`, declares `execution: 'perRecord'` and writes the row it is handed. The aggregate form, a view's `bulkActionDefs` entry with `execution: 'aggregate'`, reads as before.
- The checked `crm_create_campaign` example declares `locations: ['selection']`. Without it the example taught an action no surface draws.

`skills/objectstack-i18n/SKILL.md`: the key map's `_views.{view}` row spells its bulk group `bulkActions.{bulkActionDefs_name}`. The translation group keeps its name; it is keyed by the `name` of a view's `bulkActionDefs` entry and was never the retired view key. An action placed at `selection` is translated under `_actions`, like any other action.

Neither file grows. In the actions rule the new text is paid for inside the file: the retired key's two mentions, one clause of the bulk bullet that its next clause repeated ("only ids the caller can read", before "one the caller cannot read refuses the whole call"), the bullet's pointer to the example (the example now declares its placement itself), and the location table's column padding. In the i18n entry the flow-step bullet no longer glosses `approvals` as "(approval)" and `screens` as "(screen)".

The two `objectstack-ui` eval cases that graded an answer on the retired key (a bulk "Add to campaign" action, and an aggregate body moved to the per-record form) now require `'selection'` and refuse a `bulkActions: [` list.

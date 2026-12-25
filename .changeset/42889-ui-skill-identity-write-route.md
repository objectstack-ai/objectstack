---
'@objectstack/skills': patch
---

Clause-②: no
Metadata-protocol: none

The `objectstack-ui` skill names the route for a button that grants a position or a permission set. `rules/actions.md` said only that an identity-assignment write from an action body is refused, and pointed to `objectstack-automation`. It now names the four objects a body may not write (`sys_user_position`, `sys_user_permission_set`, `sys_invitation`, `sys_member`) and says what such a button is: a `type: 'flow'` action whose flow runs `runAs: 'user'`, so the grant is written with the caller's own rights, an administrator's or a covering `adminScope`. The full rule stays in `objectstack-automation`.

The page stays at its size. To make room, the multi-reason sentence under `refusals` shrinks to a pointer (its text stands in `objectstack-data`, Declared refusals), the child-line paragraph says in fewer words that an import with automations off is not priced by the hook, and a few sample values, connecting words and one ADR number are dropped. Eval case 31 of `views-apps-actions-pages.json` now requires the route in the answer and refuses a flow written with `runAs: 'system'`.

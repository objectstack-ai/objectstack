---
'@objectstack/skills': patch
---

docs(skills): objectstack-platform no longer teaches copying a permission set or position under a new name

Clause-②: no
Metadata-protocol: none

`objectstack-platform`'s `SKILL.md` (trap 2) and `references/bootstrap.md` (§ Customizing an installed package) said a permission set, position or capability is never overridden and should be copied under a new name ("Save as new"). Both now say it is never overridden and that Setup adjusts a set's cells or a position's sets in place, linking to `objectstack-data`'s § An installed app's access is adjusted in Setup, in place. Neither says cloning is never used, so row-level rules keep their clone.

Eval case 11 of `evals/config-plugins-ops.json` now expects the in-place adjustment in Setup for narrowing HotCRM's `crm_sales_rep`, and no longer requires "Save as new".

Both ratcheted files stay at their token ceilings: the link is paid for by wording cuts in the same files.

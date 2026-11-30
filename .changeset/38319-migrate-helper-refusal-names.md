---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` names the input that blocks a composed package, and the items a site sits in

Clause-②: no
Metadata-protocol: none

In a `composeStacks([…])` project, a site in package N is written only while every input before it is a stack literal, because only then can the command count which input built package N. When an earlier input is built by a helper, the site is still refused (`not written [helper]`), but the reason used to be that earlier input's own one ("the value is built by `createServiceStack(…)`, not written as a literal"), which read as if that input had built the site. It now says which input of `composeStacks(…)` built package N is unknown, names the earlier input that blocks the count and why, and keeps the refusal kind. A site in a package whose own input is helper-built still names that input's builder, as before.

Each mechanical change left for the author is also printed with the items its path indexes into, by name, in a line such as: where packages[6] is `com.acme.sales`, permissions[3] is `sales_rep`. The path itself, the `--json` output and which sites are written do not change.

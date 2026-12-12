---
'@objectstack/objectql': patch
---

fix(objectql): every held copy of a packaged validation rule is reported, one per `.custom` package that holds it

Clause-②: no
Metadata-protocol: none

When two `.custom` customization packages extend one object and each carries a validation rule under a name a package ships (a state a package upgrade can reach, since the load path reports such copies and never refuses them), the served object read's `_validationRuleProvenance` decoration now lists a `held` entry for each of them, each naming its own package. Before, the second copy replaced the first, so the decoration named one held copy, and a console reading the other pair showed its rule, which does not run, as live. Which rule runs is unchanged: the package's rule, as before. The entry shape is unchanged. Nothing to migrate.

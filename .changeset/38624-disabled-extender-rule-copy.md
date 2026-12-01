---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
---

fix(objectql): a tenant's copy of a packaged validation rule is judged against the rule the object serves while an extension package is disabled

Clause-②: no
Metadata-protocol: none

When two packages extend one object with a validation rule of the same name and the later package is disabled, the object serves the enabled package's rule. Saving the object with a copy of that rule that changes only its `message` or `active` was refused with "this copy changes `condition`", because the save door compared the copy with the disabled package's rule; a copy carrying the disabled package's condition was accepted. The save door now judges a rule name an enabled layer ships against the rule the object serves, so the reworded copy saves and the disabled package's condition is refused.

A rule name that only a disabled package ships stays reserved for that package, which takes it back when it is enabled again: a copy that changes its condition or type is still refused, and the refusal now says that the rule's package is switched off. Its `message` and `active` can still be changed. Only a package's code extensions reserve a name. The registry's load report (`validation_rule_copy_changed`) judges the same way, so reading the object with the disabled package's extensions included, as schema sync does, no longer reports a copy of the served rule.

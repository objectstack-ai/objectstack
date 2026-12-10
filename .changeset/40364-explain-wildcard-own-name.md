---
'@objectstack/lint': patch
---

docs(lint): `os explain ai-skill-tool-wildcard` says a legacy spelling that is a tool's own name is listed too

Clause-②: no
Metadata-protocol: none

`os explain ai-skill-tool-wildcard` described the fix line as listing, for a match on the old `action_<action>` spelling, the qualified name of each object-bound action it aliases. It now also says what the rule already does when that spelling is a tool's own name (a top-level action, a tool record or a platform tool): the fix line lists that name beside the actions it aliases. Explanation text only; the rule, its verdict and its fix line are unchanged.

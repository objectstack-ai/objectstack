---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(setup): "Check if someone can access" says why a person can open a record

Clause-②: yes (widening)
Metadata-protocol: none

- Setup → Access Overview → "Check if someone can access" ends its answer about one record with the reason: for example "Why they can view this record: sharing rule "Deals to sales" opens it to Mei." It says so in an organization with one company, and for an administrator who checks their own access ("… opens it to you"). Before, only an organization with two or more companies got a reason, and only about another person.
- The sentence that names the record's company is unchanged and, where it is shown, stays the only one. A record that the person cannot open reads as before, and so does an answer from a server that sends no reason.
- A sharing rule without a label is called "a sharing rule". Before, the sentence about the company showed the rule's API name. A kind of reason that this console does not know reads "another access setting".
- `@object-ui/i18n` gains keys under `setupAccess.accessOverview.explain` in the `setup-access` namespace, in every console language: `whyRecord`, `co.ruleUnnamed`, `co.other`, and the group `you` (`why`, `owner`, `own`, `share`, `rule`, `ruleWithin`, `ruleUnnamed`, `approval`, `queue`, `other`).

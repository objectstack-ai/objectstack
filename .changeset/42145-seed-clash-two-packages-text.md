---
'@objectstack/lint': patch
---

docs(lint): the `seed-record-key-repeated` texts say that a clash between two packages is refused

Clause-②: no
Metadata-protocol: none

The validating-metadata page and the comment on this rule in the shipped rule list still said that two packages' seeds are never judged against each other. They now say what the rule and the seed load do: two packages of a composed stack are judged once, in load order, the error names both, and the value of the package earlier in the load order stays. Text only: no rule, verdict or message changes.

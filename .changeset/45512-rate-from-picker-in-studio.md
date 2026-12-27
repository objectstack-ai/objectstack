---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): Studio picks the record whose exchange rate an amount takes over

Clause-②: no
Metadata-protocol: none

The home currency section of an amount in the Studio field editor has a new optional picker, "Take the rate from", for `homeAmount.rateFrom`. It appears once the home amount field, the document date and the rate field are set, and lists each single-value lookup whose delete behavior is Restrict, with the amounts of its object that store a home currency amount. Clearing the three fields clears it too. The rate field picker no longer offers a field another amount uses with another such lookup, which the save refuses.

---
'@objectstack/spec': patch
---

fix(spec): the two protocol-19 upgrade entries for a required field hidden by a user-reading `visibleWhen` say the hidden user cannot create a record with the form

Clause-②: no
Metadata-protocol: none

Text only. The `reason` of `form-required-in-gated-section` and of `form-required-hidden-by-identity-visible-when` said such a user "could never submit the form". The rule judges creation, as its lint message words it: a signed-in user the predicate hides the field from cannot create a record with the form, while an edit of a record that already holds the value is not refused. Both entries now say so. What each entry tells an author to do is unchanged.

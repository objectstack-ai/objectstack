---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
---

A create form with steps saves when a rule reads a field nobody has touched

Clause-②: no
Metadata-protocol: none

A `visibleWhen` that read an optional field the person had left alone stopped
the last step of a create wizard: the untouched field had no key in the record,
the rule failed to evaluate, and Create was refused with "The visibleWhen rule
could not be evaluated", although the rule was right. A `requiredWhen` in the
same position was not judged at all. The wizard now reads an untouched field of
any of its steps as empty, as the one-page form does, both while it draws a step
and when it checks the whole form before saving.

- Nothing new is written: an untouched field is still left out of the save.
- A rule that is really broken, such as one naming a field the form does not
  have, is still refused and named. An edit wizard is unchanged.
- After a server refusal that names a field drawing no input (a `hidden` one, or
  one in a section that is still folded), the next submit goes through. It used
  to be held.

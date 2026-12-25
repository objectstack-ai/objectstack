---
'@object-ui/plugin-form': patch
'@object-ui/components': patch
---

A form with steps saves what the one-page form saves when an answer is hidden or a pick finds nothing

Clause-②: no
Metadata-protocol: none

- **An answer that a later change hides is cleared on every step.** A person
  filled a field on step 2, went back, changed the answer its `visibleWhen`
  reads, and jumped past step 2: the value was still saved, from a field they no
  longer saw. The change now clears it at once and names it in the notice, as on
  the one-page form. This holds for create and edit wizards.
- **A value in a field that was never shown stays.** Walking through its step
  used to clear it: a default on a create, a stored value on an edit.
- **A lookup pick that finds a yes/no field empty no longer holds the save.** It
  wrote `null`, a rule such as `!record.vip` could not be evaluated on it, and
  Create was refused although the rule was right. The pick now answers "no", the
  value the form opens such a field at. A later pick still fills it, and a field
  the server fills on save is still left to the server.
- On a create form of any layout, a yes/no field that holds `null` reads as "no"
  in the form's rules.
- A change made on a step is kept when another step is opened from the step list
  and draws a yes/no field nobody has answered. It used to be put back.
- The value of a field whose `visibleWhen` reads a formula is no longer cleared
  at the moment the form finishes loading the object's formulas.

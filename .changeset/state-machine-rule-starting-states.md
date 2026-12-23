---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): a State machine rule made in Studio's Validations tab names its starting states, so it can be saved

Clause-②: yes (widening)
Metadata-protocol: none

A State machine rule added in the Validations tab and left on its defaults was refused at every Save, and the refusal took the object's other changes with it: the rule named no `initialStates`, and the tab had no control for them. The same happened when "May be cleared" was ticked on a rule that runs on Update only.

The rule editor now has "Starting states". It offers the status field's own options as checkboxes, or takes comma-separated text on a field that declares none. A stored state the field does not offer is shown, marked and kept.

A rule that needs a starting state and has none waits in the tab, marked as not saved, as a rule with no field or message already did. The same goes for an edit of a saved rule that would leave it without one, such as ticking Create or unticking its last starting state: the saved rule stays as it was until a state is chosen, and the object's other changes still save.

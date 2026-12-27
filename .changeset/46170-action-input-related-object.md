---
'@object-ui/app-shell': patch
---

fix(studio): a Lookup input of an action can be finished in the action editor

Clause-②: no
Metadata-protocol: none

The action editor's Inputs list offers the Lookup type and had no control for the object it looks up, which the save requires, so an input made there was refused until the object was set in the raw details. An input whose type is Lookup or Master-detail, and that is not bound to a field, now shows **Related object**: the same object picker the field editor uses. Changing the input to a type that is not a reference, or binding it to a field, removes the object with it. An input that names an object the picker does not know keeps it.

---
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

fix(ui): a form that says the record cannot be created no longer creates it

With New closed on an object that has inline child lines, or for a person without the create grant, the form said that the record could not be created and locked its header, but **Add line** and **Save** still worked and stored the record. The form now offers neither. The same holds on the edit side: where the record cannot be edited, its lines are read-only too and there is no Save.

The typed `/new` address of an object whose New is closed now opens the object's list, as `?form=new` already opened no form.

Clause-②: no
Metadata-protocol: none

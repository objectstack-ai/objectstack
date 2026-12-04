---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): the out-of-office delegation form says its dates are in local time, and no longer offers a Delegator picker

Clause-②: no
Metadata-protocol: none

Who sees it: anyone filling in an out-of-office delegation (Approvals → Delegations), and an administrator on the Setup grid.

- **Valid From and Valid Until state the same, true time basis.** Valid Until's help used to say the time was UTC, and Valid From's said nothing; the form's date-and-time control takes both in the browser's local time and saves an exact moment. Both now say so, in every shipped locale. What is stored, and how the window is judged, is unchanged.
- **The Delegator is no longer an editable picker.** A delegation always names its author as the delegator, so the field now declares `uiReadonly: true`: the create and edit dialogs show it locked and filled with you, with no clear or browse control, grids and the record page do not offer to edit it, and the console leaves it out of the write so a new delegation is saved with the acting user as before (`defaultValue: 'current_user'`, and the delegation write guard stamps an omitted delegator). REST, import and system writes keep the field, and the write guard still refuses a delegator other than the caller with `403 FORBIDDEN`.

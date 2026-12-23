---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

fix(app-shell): Cancel in the flow, object, dashboard, report and form designers asks before it drops unsaved work

Cancel used to restore the page at once, so one press lost everything added since the last save. With unsaved changes it now asks once, says what will be lost, and offers to keep editing or discard; without any it closes at once, as before. The form designer's Discard says when the saved, unpublished draft goes too, and on a new form that was never saved it goes back to the list.

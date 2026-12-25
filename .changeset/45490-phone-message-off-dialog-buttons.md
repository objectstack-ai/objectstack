---
"@object-ui/app-shell": patch
---

fix(app-shell): on a phone a message no longer lies over the buttons of an action's dialog

Clause-②: no
Metadata-protocol: none

An action with values that was started from a record and refused showed the refusal twice, in its dialog and as a toast, and on a phone the toast lay over Confirm for its four seconds. The record page now shows a refusal once, in the dialog, as the other pages do since #43605. An action without values still shows it as a toast.

On a phone, messages also stand at the top while a dialog is open: above the dialog when there is room, otherwise below its header. The message of the action before no longer covers the buttons of the dialog opened next. A message that is leaving takes no presses, on every screen size.

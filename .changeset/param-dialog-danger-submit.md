---
'@object-ui/app-shell': patch
---

fix(app-shell): a danger action's param dialog paints its submit button destructive

Clause-②: no
Metadata-protocol: none

An action that declares `variant: 'danger'` and collects params now asks with a red (destructive) submit button in its param dialog, as the param-less confirm dialog already did. Before, the trigger was red but the dialog's submit was the default style. Both param-collection handlers (the console action runtime and the record page) hand the dialog the flag from the action's existing `variant`; no new key. Any other action's submit is unchanged.

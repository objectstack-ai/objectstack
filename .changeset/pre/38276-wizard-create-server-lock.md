---
'@object-ui/plugin-form': patch
---

fix(plugin-form): a create wizard's final-submit required check no longer judges a field's server lock `readonlyWhen`

Clause-②: no
Metadata-protocol: none

On a CREATE wizard the final-submit gate now drops a field's `readonlyWhen`, as the form renderer already does on a create (ADR-0163, "The server lock": a conditional lock is not judged on a create). Before, a `readonlyWhen` that was TRUE over the new record's values made the gate skip that field's required check, so the wizard sent a create with the required field empty and the person met the server's refusal after the last step instead of the field's own required mark. An EDIT wizard still judges the lock: a locked field is not demanded.

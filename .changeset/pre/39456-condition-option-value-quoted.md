---
'@object-ui/app-shell': patch
---

fix(app-shell): the condition builder writes a picked option value as a string, whatever it is spelled like

Clause-②: no
Metadata-protocol: none

On a choice field, the condition builder's value picker stores the option's value. An option whose value is spelled `true`, `false`, `null` or a number, or shaped like a path (`user.x`), was written unquoted, so the condition compiled to a boolean, null, a number or a field reference and never matched the record holding that option. A value that is one of the field's option values is now always written as a quoted string, and a stored condition written that way opens as a row again. Other values (a comparison with null, a reference to another field, a literal no option carries) are written as before.

---
"@object-ui/components": patch
"@object-ui/plugin-form": patch
---

Create form: a field whose computed default comes to nothing no longer says "Set automatically when saved.".

A default such as `'some_position' in current_user.positions ? current_user.id : null` is worked out as the form opens. For a person without that position the field is rightly empty, but the form still promised a value, and the save stored none. The line is now left out wherever the form worked the default out and the save would leave the field empty too. That includes a default that cannot be evaluated over the values the form holds; the line comes back if a change gives it a value and the person clears the field.

A default only the server can answer, such as `NOW()`, keeps the line. Which fields are required is judged as before.

Clause-②: no
Metadata-protocol: none

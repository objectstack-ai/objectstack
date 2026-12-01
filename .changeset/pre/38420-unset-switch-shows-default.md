---
'@object-ui/app-shell': patch
'@objectstack/console': patch
---

fix(app-shell): an unset switch on a Studio metadata form shows the default its schema declares

Clause-②: no
Metadata-protocol: none

A switch on a Studio metadata form drew every unset value as off. Where the schema gives the key a default of `true`, that is the opposite of what runs: a knowledge source that stores neither `aiExposed` nor `refresh.onRecordChange` is searched by AI agents and kept in step with its records, while both switches read off beside help text saying "On by default". Such a switch now draws the default in effect, in edit and in read-only mode. It holds for every boolean row of a form whose schema default is `true`, among them an agent's, skill's, app's and email template's `active`, an object's capability switches such as `enable.apiEnabled`, and a dashboard header's `showTitle`.

Nothing is written for it: an item you open and save without touching the switch still stores no value for the key and keeps following the default. Toggling the switch stores an explicit `true` or `false`, as before. A boolean with no declared default still draws off when unset, and a stored `false` draws off.

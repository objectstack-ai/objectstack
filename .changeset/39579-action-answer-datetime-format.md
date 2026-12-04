---
'@objectstack/spec': minor
---

feat(spec): a `datetime` answer-field format, so a result dialog can show a moment in time in the workspace's zone and language

Clause-②: yes
Metadata-protocol: added

Who sees it: an author declaring an action whose server answer carries a moment in time, such as the expiry of a key just created.

- The action answer's format set gains `datetime`. A `resultDialog.fields` row, a `preflight.fields` row, a table column's cell and the dialog-level `resultDialog.format` all accept it; every format and row that parsed before parses unchanged.
- Renderer contract: the value is an instant, an ISO 8601 date-time string with `Z` or a `±hh:mm` offset (what `Date.prototype.toISOString` answers). A renderer draws it through its one date display path, in the workspace time zone when one is set (else the viewer's own) and the display language, so a result dialog and the list beside it show the same date and time. The copy control copies the answered string unchanged. Any other value, a date-only `YYYY-MM-DD` and a date-time with no zone included, does not fit and draws as `json`, as answered. In a table cell it draws without a copy control.
- What this release does in the console: it still draws a `datetime` value as `json`, as answered, until the console half (#39428) lands.
- `datetime` is the only time word added: `date`, `time` and `timestamp` are still refused as unknown formats.

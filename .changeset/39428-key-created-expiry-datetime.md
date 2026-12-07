---
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

The three "created" dialogs that reveal a new credential now show its expiry as a local date and time (#39428): API key created (`sys_api_key`, also used from My Keys), the AI service account's API key created (`sys_user`), and SCIM credential minted (`sys_scim_connection_credential`).

- **Before:** the expiry row was declared `format: 'text'`, so the dialog showed the raw UTC string the server answered (`2027-03-03T23:11:20.598Z`), which could fall on a different day from the date the list showed for the same key.
- **Now:** the row is declared `format: 'datetime'`. The console draws it the way a `datetime` list cell does, in the workspace time zone (else the viewer's own) and the display language. The copy button still copies the ISO string as answered. A SCIM credential minted with no expiry answers `null`, which draws as it did before.
- The servers' answers are unchanged.
- Studio's action preview now types its result-dialog mock by the console's derived result-dialog type, so the format word it shows covers every format the spec allows, `table` and `datetime` included.

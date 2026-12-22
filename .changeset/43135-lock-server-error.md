---
'@objectstack/plugin-auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(plugin-auth, console): a sign-in that a server fault ends no longer counts toward the sign-in lock, and the login page says the server is unavailable in the reader's language

Clause-②: no
Metadata-protocol: none

A password sign-in is counted as failed before its password is checked, and the count is handed back when the password was not the reason it failed. When a database fault ended the request with a bare `500`, nothing handed it back, so a few faults in a row could lock an account whose owner typed the right password. The count is now handed back on every such answer. A wrong password still counts, also when a fault then ends its request.

The login page showed the server's English sentence for `503 SERVICE_UNAVAILABLE` in every language. It now reads a localized sentence in all 11 languages: sign-in is temporarily unavailable because of a problem on the server, try again in a moment.

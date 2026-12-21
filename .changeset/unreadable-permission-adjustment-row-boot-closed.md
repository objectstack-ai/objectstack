---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the boot serves an unreadable permission set adjustment row closed, as the reads do

Clause-②: no
Metadata-protocol: none

When the stored body of an app's permission set adjustment row (`permission_extension` in the app's paired `.custom` package) cannot be read (it does not parse, it is not an object, or it names no set), the boot hydration now registers the row as the set's unreadable row, the same registration the list read makes: the set grants nothing until the row is repaired or deleted (ADR-0168 D4.7). The boot counts the row as loaded and invalid and prints one `error` line, `[metadata_extension_unreadable]`, that names the row, why it cannot be read, what is served meanwhile and where it is repaired: Setup → Permission sets, by adjusting the set again or restoring the app's default.

The boot and the read-side hydration register such a row through one function (`serveUnreadableStoredPermissionExtension`), so the two serve the same row the same way. An unreadable row with no name, or bound to no package, closes nothing and is named, as for `position_extension`.

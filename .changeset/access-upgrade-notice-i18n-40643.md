---
"@objectstack/plugin-security": patch
---

Clause-②: no
Metadata-protocol: none

The access upgrade notice (`security.access_upgrade`) is now in the reader's language and lists what to do.

After an upgrade that renamed, removed or collided with a permission set, position, sharing rule or capability the organization's access settings name, the administrators' notification now lists each finding itself with the step it suggests: a switched-off item that may be active again under a new name, a switch that covers nothing, a stored sharing rule that shadows a declared one, a permission set or sharing rule that names a missing object, field or capability, and a permission set that lacks a field restriction a package-shipped set now has. Its title and body are keyed text, rendered per recipient in their language from `@objectstack/plugin-security`'s own catalog (all eleven shipped locales). When nothing in it needs the administrator's action, it says so. It no longer points to a server log line; it names the Setup page that holds the full findings (Setup › Notifications › Notification Events, in each language's own labels). The payload's `counts` and `findings` and the notification's dedup key are unchanged, and the server log still carries every finding for the operator.

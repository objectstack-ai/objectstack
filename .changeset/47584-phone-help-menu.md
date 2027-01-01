---
"@object-ui/app-shell": patch
---

On a phone, an app's home page now ends with a "Help & Documentation" row. It opens the help menu that the question mark opens on a computer: this app's docs (for an app that ships some), all documentation, the online documentation and About. Keyboard shortcuts are left out, because a phone has no keyboard for them. Before, a phone had no way from an app to its docs. Nothing changes from 768 px up.

`HelpMenu` takes `trigger="row"`, which draws its trigger as a row of the app's menu instead of an icon button; without it the component is as before.

Clause-②: no
Metadata-protocol: none

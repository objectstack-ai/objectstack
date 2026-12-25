---
'@object-ui/app-shell': patch
---

feat(studio): an administrator adds fields to Users and Organizations in Studio

Clause-②: no
Metadata-protocol: none

- **Where.** Studio › Organization customization › Objects lists Users and Organizations, and no other object of the platform. The menu count and the command palette hold the same two.
- **What.** Each opens on the object page an installed app's object has: Add field with every field type, a required field, validation rules, and a new label, help text or placeholder for a shipped field. Save puts them into the organization customization package.
- **Read-only there.** The field layout and the actions, because that package takes neither. A label typed in a translated language is saved as the field's own text, not as a translation, and the page says that such a reader keeps seeing the shipped translation.
- **Refusals.** A field or a rule that would stop people from signing up is refused at the save in the server's words, and the edit stays open.
- **Unchanged.** The object page of an installed app, and the platform's own packages, which the package switcher does not list.

Nothing to migrate.

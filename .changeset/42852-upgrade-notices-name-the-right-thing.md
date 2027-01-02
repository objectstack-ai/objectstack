---
"@objectstack/spec": patch
"@objectstack/metadata-protocol": patch
---

Clause-②: no
Metadata-protocol: none

Three texts an upgrade shows now say what is true and what can be done. No behaviour changes.

- **The notice for a related list's moved title.** Where a child object has two relationships to one parent and the parent is defined elsewhere, the notice named the child alone (`{ list: 'contact', label }`), which titles both lists. It now names the one list (`contact.backup_company`), as the notice for the columns does. This holds for the notice on a stored row and for the TODO of `os migrate meta`.
- **The start-up line `[metadata_spec_invalid]` of a stored item.** It advised to "delete the sys_metadata row". It now leads with the correction in Studio, then gives the address of the delete, what the delete costs, and what to do where the item's package takes no saves. For an item of no package it gives the address on the condition that no package has an item of the name, and says what happens otherwise. It also says that the server can refuse the delete.
- **The upgrade entry on two holders of a default permission-set name.** It said that such a deployment starts. It now says which one starts (two installed or configured packages) and which one does not (a configured package and a set made in the system), and names the command that lists and deletes those sets and what to compare before the deletion.

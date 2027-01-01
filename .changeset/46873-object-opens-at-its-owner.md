---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

Studio: an object opened at the address of a package that does not own it goes to the app it belongs to.

- `/studio/<app>.custom/metadata/object/<object>` drew an installed app's object as an editable page, and every Save on it was refused. The address of a person's own package and of the organization customization package did the same. Each now opens the object at the package that owns it, on the same tab, where what is added to it can be saved.
- An object the package itself owns, or has only drafted, opens where it did, and so do Users and Organizations in the organization customization package.

Clause-②: no
Metadata-protocol: none

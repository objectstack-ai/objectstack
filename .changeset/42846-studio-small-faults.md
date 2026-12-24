---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Six small faults in Studio are fixed.

- **Validation rules.** The Severity and Built-in format lists show words in your language instead of `warning`, `info`, `url` or `email`.
- **Menu counts of a customization package.** An item you changed belongs to the original package and is not in the customization package's own list, so the menu no longer counts it there.
- **Line under the title.** The package's icon no longer covers the first words of the description on the package Overview, nor of the note line on other Studio pages.
- **Flow steps that run another flow.** The Flow box shows the other flow's label, with its name on hover. The stored value is still the name.
- **Save and Create.** Saving or creating an item on its own page, such as a page or a permission set, now says `Saved, live now` with the item's name. When the check has suggestions for it, that one message says it is published and lists them. A refused save shows only the reason.
- **New pages.** Leaving or reloading a New page you typed nothing on no longer asks about unsaved changes. One typed letter still makes it ask.

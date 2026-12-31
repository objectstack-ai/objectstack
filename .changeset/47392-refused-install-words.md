---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): a refused marketplace install says what happened and what to do, in the user's language

Clause-②: yes (widening)
Metadata-protocol: none

- When an app from the marketplace is refused, the Console first says in the user's language what happened and what an administrator can do. The server's own text, with its code, is behind "Technical details", where it can be read and copied. Before, the page showed the server's English text.
- The page of an app says before anyone presses Install that this version does not fit this system: a mark beside the version, a note with the reason, and Install not offered. The page asks the server once, with the install door's dry run, which installs nothing. This is on systems that install apps themselves; an app opened from a hosted environment is judged when it is installed, as before.
- The sentence is chosen by the refusal's code. A code without a sentence of its own reads a general one.
- `@object-ui/i18n`: the marketplace strings gain `marketplace.install.refused.*`, in every language. `marketplace.install.localManifestConflict` no longer takes `{{message}}`.

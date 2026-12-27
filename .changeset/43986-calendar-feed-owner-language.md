---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): the events of a subscribed calendar say "Open in the platform" in the language of the person who made the link

Clause-②: no
Metadata-protocol: none

Each event in a calendar subscription ends with a line that opens its record in the platform. That line was English for everyone. It is now in the language set on the link owner's own account; when they have set none, in their organization's language, then in the app's default language, and in English when none of these names a language the platform has. The words are the same as in the help text of the link's address field in Setup, in all eleven languages.

Nothing about a link changes: people who already subscribed see the new line after their calendar app's next refresh.

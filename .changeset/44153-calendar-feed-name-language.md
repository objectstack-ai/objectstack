---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth): a subscribed calendar is named in the language of the person who made the link

Clause-②: no
Metadata-protocol: none

A calendar subscription was named with the calendar view's label exactly as its author wrote it, so a person who reads the app in another language saw a name in their calendar app that the app itself never shows them. The calendar now has the name the view has on screen, in the language set on the link owner's own account; when they have set none, in their organization's language, then in the app's default language. A view with no translation keeps the name its author wrote, and one of "My views" keeps the name its owner gave it.

The list of calendar subscriptions shows the same name, and the help text of its Name field now says that the name is in the language of the person the link belongs to. For links that already exist, and after a language or a view's name changes, the calendar app has the new name at its next refresh and the list follows within an hour of that. Links do not change, and nobody has to subscribe again.

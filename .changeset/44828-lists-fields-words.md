---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
'@object-ui/react': patch
---

fix(console): lists, field controls and record pages say nothing in English that the reader's language can say

Clause-②: yes (widening)
Metadata-protocol: none

The last texts these screens wrote in English for everyone now come from the language packs, in every language the console ships. A component used without a language provider keeps its English.

- **Lists.** Naming, adding and removing a filter tab, a filter bar with no field, the bar of selected records outside the grid, the row height button, the names of the cells of an import preview, the gallery's loading line, and the notice of a list the reader may not see.
- **Field controls.** Location, signature, QR code, tags, picked people and capabilities, the default title of the record picker, and the word a list cell shows for a stored vector or grid. The read-only QR code button now reads "Show QR code", as the editable one was already named. The two buttons of the location control wrap on a narrow screen, where the longer German words ran out of the card.
- **Record pages.** The notices of a block the reader may not see, an empty history, the count of fields a new record filled in, and the send button of a reply.
- **Assistant.** The line of a running turn, the headings and the decision line of a tool card, and the count of sources.
- **Pages around them.** A block that failed to draw or is still loading, an action that failed without a reason, the dismiss button of a notification, the create and edit app pages, a shared record's banner, and the login sentence for an email domain with no SSO provider. `LoginForm` takes that sentence as the new optional label `ssoNoProviderText`.
- **Studio.** The words around an item's history, layers, details drawer, type actions, Quick Find and filter bar editor, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.

Some English changes with it: the row height button writes "Compact" and "Extra tall" instead of the stored `compact` and `extra_tall`; a block or a page that is still loading reads "Loading…" without its technical name; the bar of selected records reads "3 selected" as the grid's does; and loading lines end in `…` instead of three dots.

Nothing to migrate.

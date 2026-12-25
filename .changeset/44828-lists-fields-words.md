---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
'@object-ui/react': patch
---

fix(console): lists, field controls and record pages say in the reader's language what they said in English

Clause-②: yes (widening)
Metadata-protocol: none

These texts were written in English for everyone. They now come from the language packs, in every language the console ships. A component used without a language provider keeps its English.

- **Lists.** Naming, adding and removing a filter tab, a filter bar with no field, the bar of selected records outside the grid, the row height button, the names of the cells of an import preview, the gallery's loading line, and the notice of a list the reader may not see.
- **Field controls.** Location, signature, QR code, tags, picked people and capabilities, the default title of the record picker, and the word a list cell shows for a stored vector or grid. The read-only QR code button now reads "Show QR code", as the editable one was already named. The two buttons of the location control wrap on a narrow screen, where the longer German words ran out of the card.
- **Record pages.** The notices of a block the reader may not see, an empty history, the count of fields a new record filled in, and the send button of a reply.
- **Pages around them.** A block that failed to draw or is still loading, an action that failed without a reason, the dismiss button of a notification, a shared record's banner, and the login sentence for an email domain with no SSO provider. `LoginForm` takes that sentence as the new optional label `ssoNoProviderText`, and shows it in place of the server's English answer for such a domain.
- **Studio.** The words around an item's history, layers, details drawer, type actions, Quick Find and filter bar editor, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.

Some English changes with it:

- The row height button writes "Compact" and "Extra tall" instead of the stored `compact` and `extra_tall`.
- A block or a page that is still loading reads "Loading…" without its technical name, the gallery reads "Loading records…", and loading lines end in `…` instead of three dots.
- The bar of selected records reads "3 selected" as the grid's does, and one character of a QR code is counted in the singular.
- A gallery record opens under the title "Record Detail" instead of "Gallery Item", and the record picker is titled "Select record" instead of "Select Record".
- An action chain that failed without a reason reads "Action failed" instead of "Chain failed".
- In Studio, the lock badge no longer names a decision record, the button of the details drawer reads "Open full page", and the placeholder of a stored password reads "•••••••• set — leave blank to keep".

Nothing to migrate.

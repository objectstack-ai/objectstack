---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/plugin-charts': patch
'@object-ui/plugin-gantt': patch
---

fix(console): a chart that cannot draw everything says so in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

A chart that leaves rows out, moves an axis or has nothing to draw writes one sentence that says why. That sentence was English for everyone. It now comes in every language the console ships, and names the fields and settings as before.

- **Charts.** The notes under a plot, the sentences in place of one, and the notices for a chart type the chart does not draw. English reads as before. The words are fetched when a chart first needs one, so the console's first page does not grow. Also the notice of a chart with no data source, the default title of its record drawer, and its loading line for a screen reader, which now reads "Loading chart…" like the loading line of a chart view.
- **Gantt chart.** The loading line, which now ends in `…` instead of three dots, and the word before a failure message.
- **Result dialog.** Without a language provider, the scrolling part of the dialog names itself by its title instead of a raw key.

A component used without a language provider keeps its English.

Nothing to migrate.

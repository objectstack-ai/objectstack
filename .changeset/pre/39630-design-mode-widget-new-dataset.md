---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(app-shell): in the app's design mode, a dashboard card's New dataset publishes the dataset at once into the dashboard's package and picks it for the card

Clause-②: no
Metadata-protocol: none

Who sees it: a workspace admin designing a dashboard in the app's design mode (the dashboard's Edit, or a dashboard opened from App Studio).

- **A selected card's dataset picker offers New dataset** in the design mode, as it does in App Studio. While no dataset reads one of the app's objects, the card panel says so in one sentence.
- **New dataset writes nothing until you name the dataset and press Create.** The dataset is then saved and published in the same act into the dashboard's own package (a writable app package, including a dashboard that an app's customization package owns), and picked for the card, so the dashboard you then save reads a published dataset.
- **A refused publish leaves no dataset or draft behind** and shows the server's reason in the dialog; the card stays unbound.
- **No entry where the dashboard's own package cannot hold the dataset**: an installed (read-only) app's dashboard, which the design mode saves as a customization of that app, offers no New dataset, because its cards read as the installed app's package and could not read a dataset held only in the customization package. Neither does a dashboard that names no package, or one the design mode refuses.
- App Studio's own New dataset is unchanged (it still saves a draft, published with the package).
- Known residue: a dataset created this way stays published if you then Cancel the dashboard edit.

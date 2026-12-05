---
'@object-ui/app-shell': patch
---

fix(console): switching a dashboard widget's dataset keeps only the dimensions and values the new dataset offers

Clause-②: no
Metadata-protocol: none

Who sees it: anyone editing a dashboard widget's data source in Studio or in the app's design mode. A widget picks its dimensions and values by name from the dataset it binds (ADR-0021). Switching the dataset used to change the dataset alone, so the old dataset's names stayed on the widget and saving the dashboard was refused (`422 INVALID_METADATA`, `widget-dimension-unknown` / `widget-measure-unknown`). Now the switch keeps each dimension and value the new dataset also declares and drops the rest. When the new dataset's members are not known to the picker (a typed-in name, a dataset just created beside the picker, or a catalog that lists names only), its picks are cleared and the emptied inputs say they need a value. Re-picking the same dataset changes nothing.

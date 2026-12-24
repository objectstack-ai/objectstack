---
'@object-ui/app-shell': patch
---

fix(console): a flow's form step names its saved record when the run cannot go on

Clause-②: no
Metadata-protocol: none

A screen flow's form step saves its record before the run moves on. When the run then failed in a way that cannot be retried (the run is gone, or a later step failed), the dialog showed only the failure, so a person started the flow again and saved the same record a second time. The dialog now says the record was saved, in the same words a retryable failure already uses (for example `Account "Acme" created`), as a link to the record's page where the console can route there. A failure that can still be retried keeps its Retry and its unlinked sentence, and a record the person cannot read keeps its own sentence. No metadata changed. Nothing to migrate.

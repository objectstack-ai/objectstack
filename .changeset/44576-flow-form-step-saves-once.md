---
'@object-ui/app-shell': patch
---

fix(console): a form step in a flow saves its record once, and a failed next step offers Retry

Clause-②: no
Metadata-protocol: none

A form step in a flow saves its record first and then moves the flow on. When moving on failed for a moment (the server answered `503`, or the connection dropped), the dialog kept Save, and pressing it again stored the same record a second time. A form with line items also kept Save live while the server was still answering, and a form with one field could be sent again with Enter after a failure that had already removed Save.

Now the form takes no more input once its record is saved. After a temporary failure the dialog says which record was saved and offers Retry, which moves the flow on with that record and saves nothing. After a failure that cannot be retried, Close is the only button, as before.

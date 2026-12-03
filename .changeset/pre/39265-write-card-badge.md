---
'@object-ui/plugin-chatbot': patch
---

fix(console): the chat's record-write card header badge says what the card says about the decision, not "Awaiting approval" after a Confirm

Clause-②: no
Metadata-protocol: none

After a person confirmed the record the chat proposed and the write succeeded, the card body read "Written" with a link to the record, but the badge in the card header still read "Awaiting approval" until the page was reloaded. The badge followed the tool call's pending state, which a Confirm or Cancel on the card does not change. The badge now reads the same decision the body reads: "Writing…" while the Confirm or Cancel is being sent, "Written" after a successful write, and "Cancelled" after a Cancel or "Open the full form". A write held for another approver reads "Waiting for approval", a lapsed one "Expired", and a refused one "Error", with the reason in the body. Before any decision, the badge still reads "Awaiting approval". No new strings: the badge uses the card's existing labels.

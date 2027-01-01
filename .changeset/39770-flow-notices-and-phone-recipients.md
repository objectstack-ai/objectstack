---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): a flow's warning names the object whose records were not created, and a step that sends SMS suggests phone fields

Clause-②: no
Metadata-protocol: none

- When a flow could not create some of its records, the warning names their object by its label in the reader's language: "Records not created (Invoice): 3 of 5". A flow that was refused records of two objects gave two warnings that differed only in their numbers. In `@object-ui/i18n` the text of `flowRunner.recordsNotCreated` has one more hole, `{{object}}`, in all eleven languages.
- In App Studio, a Record field recipient of a notify step suggests phone fields too where the step's channels include `sms`. Other steps suggest the same fields as before.

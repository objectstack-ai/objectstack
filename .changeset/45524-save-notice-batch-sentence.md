---
'@objectstack/skills': patch
---

docs(skills): the data skill's Save Notice section says which batch writes answer a notice

Clause-②: no
Metadata-protocol: none

`objectstack-data` `rules/lifecycle.md` § Save Notice said that a batch write sets no notice. That stopped being true for one door: the cross-object `POST /api/v1/batch` answers each create's and update's notice in `notices`, tagged with the operation's `index`. The section now says so, and names the writes that still answer none: the per-object bulk routes (`/data/:object/batch`, `createMany`, `updateMany`), a seed, an import and a nested write.

The rest of the section is reworded to pay for the added sentence, with the same rules in fewer bytes. The file's token count is unchanged.

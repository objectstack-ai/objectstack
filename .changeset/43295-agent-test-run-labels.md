---
'@object-ui/app-shell': patch
---

fix(studio): the Test run tab of an agent names the write-back object and fields by label

Clause-②: no
Metadata-protocol: none

The Test run tab of an agent named the write-back object and fields by their API names, while the Background tab beside it named them by label. The record picker's label, the warning before a run that writes, the result of a run, the value list and the refusal of a record of another object now use the labels in the reader's language. A name with no label is shown as it is. What is sent to the server is unchanged.

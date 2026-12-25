---
'@object-ui/fields': patch
---

fix(fields): a file removed while another one uploads stays removed, and two files that upload at the same time are both kept

Clause-②: yes (widening) — `FileCell`'s `onChange` gains a second, optional argument
Metadata-protocol: none

In a file or image field that takes several files, and in such a cell of a line grid, a finished upload now adds its file to the files the field holds by then. Before, it brought back the files of the moment the file was picked: one removed in the meantime returned, and the next save stored it again. When a second file was dropped on a file field while the first was still uploading, only one of the two was kept.

An image cropped while another one uploads no longer loses either of them.

`FileCell` hands its `onChange` the newly uploaded files as a second argument, `added`, when an upload into a cell that takes several files ends. The first argument is still the whole value, so an existing handler needs no change.

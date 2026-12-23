---
'@object-ui/data-objectstack': patch
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
---

Studio and Setup ask whether their metadata changed instead of downloading it again

Clause-②: no
Metadata-protocol: none

`MetadataClient` read the type list, every type's list and every item with
`cache: 'no-store'`, so opening a list a second time downloaded it whole again.
Those three reads now use `cache: 'no-cache'`: the browser keeps the answer and
asks the server about it on every use, and an answer that did not change comes
back as a `304` with no body. Nothing is shown without asking. A save, a
draft, a publish, a delete, another user, another organization, a permission
change and another language are each answered in full.

- One flow's own read and the reads the server gives no `ETag` (`_drafts`,
  `layers`, `diagnostics`, `references`, `diff`, `history`, `audit`) keep
  `no-store`.
- `GET /api/v1/meta/flow` no longer answers `304` after only the automation
  engine's verdict on a flow changed. The list's shortcut did not look at that
  verdict, so a client that sent the old `ETag` could be left with an old
  status for up to about five minutes.
- An item (`GET /api/v1/meta/:type/:name`) served from the shared cache is
  tagged with the hash the lists already use. The old one was a single 32-bit
  hash that some small edits left as it was (a label `Aa` saved as `BB`), so a
  client that sent the old `ETag` was told nothing had changed. Every item's
  `ETag` changes once with this version, so a client downloads each item once
  more.

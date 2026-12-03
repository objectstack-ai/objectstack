---
'@object-ui/app-shell': patch
---

refactor(console): the record page's discussion becomes one unit other pages can mount

Clause-②: no
Metadata-protocol: none

No visible change. The record page's comment read (comments, their reactions on either store, reply counts, resolutions and resolver names), its comment writes (post, reply, edit, delete, resolve and reopen, react), the write gates that hand each write out and the panel's two record verdicts (may the viewer moderate comments here, may they update a comment they did not write) move out of `RecordDetailView` into `useRecordDiscussion`, a hook in the same package keyed by object and record id. The record page mounts it once; it still reads the comments inside its own feed effect beside the activity, so a record page sends the same requests on open, in the same order. A second mount, for another record on the same page, shares no state with the first. The hook is internal to `@object-ui/app-shell` and is not exported from a package entry.

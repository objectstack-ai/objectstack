---
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

feat(plugin-detail): `CommentsPage` takes an optional `threadTitle`; the phone list page's comment thread names its record

Clause-②: yes (widening)
Metadata-protocol: none

`CommentsPage` takes one new optional prop, `threadTitle` (`{ label, onPress? }`, type `CommentsPageThreadTitle`). When set, a thread's header reads `label` instead of the generic thread title, and `onPress`, when set, makes the title a button. The list level's header is unchanged, and a host that passes nothing keeps today's header, so existing hosts need no change. On a phone, a thread opened from an object list page's comments page now reads its record's name in the header; a tap opens the record's page, and Back returns to the thread. A thread opened from a link before its card is read keeps the generic header. The record page's own phone comments page is unchanged.

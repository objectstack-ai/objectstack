---
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

fix(console): a claim answered 404 or 403 says the record is no longer waiting to be claimed

Clause-②: no
Metadata-protocol: none

Two queue members who claim the same record at once still end with exactly one owner. What the loser is told depends on when the server checks its claim: a claim checked while the record was still unowned answers `409 CONCURRENT_UPDATE`, and a claim checked after the other member's claim committed answers what any request gets at that moment, `404 RECORD_NOT_FOUND` when the record left the caller's sight (a `private` object) or `403 PERMISSION_DENIED` when the caller can still read it. Through the HTTP data door the late answers are the common ones. Status codes, messages and the ownership gate are unchanged.

`claimQueuedRecord` (`@object-ui/plugin-detail`) now reports a `404` or `403` as a new outcome, `{ outcome: 'unavailable', error }`, where it reported `refused` before. The Console's record page shows one sentence for it, "This record is no longer waiting to be claimed.", and re-reads the record, as it does for a `409`. The sentence does not say someone else claimed the record, because a `404` is also what a deleted record answers. `@object-ui/i18n` carries the sentence as `detail.claimUnavailable` in every shipped locale.

If you call `claimQueuedRecord` yourself and branch on its outcome, handle `unavailable` beside `taken`: both mean the record is not yours to claim, so reload it or move on. Any other refusal is still `refused`.

---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(packages)!: reverting one commit stops and asks when an item was changed since

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none — no published skill teaches the commit revert; `content/docs/api/metadata-api.mdx` and `content/docs/api/client-sdk.mdx` carry the rule and are updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed or reshaped, and no stored row is rewritten; what narrows is the answer of the per-commit revert door when an item of the commit was changed since, and the caller's remedy is one request member -->

**BREAKING** Reverting one commit (`POST /api/v1/packages/ID/commits/COMMIT/revert`, `revertCommit`, `client.packages.revertCommit`) no longer takes away a change that was made after the commit without asking.

FROM: the revert put every item of the commit back to what it was before the commit. If a colleague had edited one of those items in the meantime, their edit was replaced, and the answer said `success: true`.

TO: the revert first compares every item of the commit with what the commit wrote. If an item was edited, deleted, or deleted and created again since, nothing is written and the answer is `409 COMMIT_REVERT_CONFIRMATION_REQUIRED`. It lists each such item: what it is, how it was changed, who changed it and when. A commit with no such item is reverted in one call, as before. An item is not asked about when nothing in the same revert can make its restore possible: people hold its name, another package defines the name now, or the package cannot hold it. It is listed in `failed`, or in `kept` when you choose `keep`, which needs no restore. Any other item whose restore would be refused is asked about like the rest, because an earlier item of the same revert may make the restore possible (a permission set that grants on an object the revert puts back first).

What to do: send the request again with your choice for the whole revert.

- `{ "laterEdits": "keep" }` keeps those items as they are and reverts the rest. The answer names them in `kept`.
- `{ "laterEdits": "replace" }` reverts them too. The answer names them in `replaced`.

Send the `findingSet` of the refusal along and the revert asks again if an item was changed once more in the meantime. A revert that keeps every item answers `success: true` and records no revert commit. A save that lands while the revert runs is not replaced: that item is listed in `failed`.

A commit recorded before this release does not say which version it wrote, and neither does a later commit for an item that someone saved again while the commit was being written. Where the history of an item still gives one answer, the revert uses it. Where it does not, the revert says that it cannot tell (`change: "unknown"`) and asks. A script that reverts such commits unattended has to send `laterEdits`.

Rolling a package back to an earlier commit (`POST /api/v1/packages/ID/rollback`) takes the later commits back as before and does not ask. Its answer now lists the items whose later change it replaced, in `replaced`.

In Studio, the Revert button of the commit history shows one dialog in this case, with the items, who changed them and when, and the two choices. A revert that could not put every item back now says which items were reverted and which were not, where it used to say "Revert failed: HTTP 200".

New in `@objectstack/spec/api`: `RevertPackageCommitRequestSchema`, `CommitRevertConfirmationDetailsSchema`, `kept` and `replaced` on the revert answer, `replaced` on the rollback answer, and `writtenVersion` on each item of a listed commit (ADR-0067 D3, amended).

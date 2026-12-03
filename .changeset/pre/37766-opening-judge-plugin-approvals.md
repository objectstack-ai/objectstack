---
'@objectstack/plugin-approvals': patch
---

**Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.

refactor(approvals): the first-request check asks the opening judge in `@objectstack/metadata-core` (ADR-0162 D5)

Clause-②: no
Metadata-protocol: none

The check an approval's first request makes on a field its object closes on now calls `judgeApprovalOpening` from `@objectstack/metadata-core`, the same judge the authoring rule `validateApprovalClosedStates` asks. `approval-opening-check.ts` re-exports it and its types under the names it exported before. Which approvals open, the refusal and its sentences are unchanged.

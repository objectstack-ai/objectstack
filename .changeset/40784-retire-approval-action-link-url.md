---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals)!: the unused `ApprovalService.actionLinkUrl` is removed

Clause-②: no (narrowing) — removes one public method of the exported `ApprovalService` class; no metadata key is added or narrowed
Metadata-protocol: none
Skills-docs: none — no published skill or docs page names the method

<!-- adr-0087: not-required (runtime-export-retired @objectstack/plugin-approvals#ApprovalService.actionLinkUrl) A host-facing method of a published runtime class with no metadata surface: no Zod schema, no spec contract, no stored row names it, so there is nothing for objectstack migrate meta to rewrite; the compiler names the break at the call. -->

`ApprovalService.actionLinkUrl(rawToken)` put a one-tap approve or reject token into the address of the confirm page. Nothing in the platform has called it since reminders stopped carrying one-tap links, so it is removed. The confirm page itself (`/api/v1/approvals/act`), `issueActionTokens`, `peekActionToken` and `redeemActionToken` are unchanged, and a link already sent still opens and still decides. Approval e-mails are unchanged too: they link to the request, not to this page.

**BREAKING** for host code that calls the method. No metadata changes.

- FROM `ApprovalService.actionLinkUrl` TO the address written out in your own code, where `origin` is your deployment's public address without a trailing slash (the method trimmed one), or empty for a relative link: `${origin}/api/v1/approvals/act?token=${encodeURIComponent(rawToken)}`

As before, never store such a link: whoever holds it can decide as that approver until it is used or expires.

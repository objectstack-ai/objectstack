---
'@objectstack/types': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/runtime': patch
---

fix(share-links): a public share link serves no more than its owner may read, shaped for an anonymous reader

Clause-②: no
Metadata-protocol: none

The record a public share link serves (`GET /share-links/TOKEN/resolve`), and the conversation messages a conversation link exposes (`GET /share-links/TOKEN/messages`), are served in one field shape on both mounts of those routes:

- no field the link's owner may not read, judged when the link is redeemed;
- shaped as for a reader who holds no permission set and no capability: a field with a `maskingRule` is served masked, and a field gated by `requiredPermissions` is not served, whatever the owner holds;
- the link's `redactFields` still narrow it further.

Which links serve does not change. A link whose owner cannot be resolved (it names none, or the owner may no longer read the object) keeps serving, in the anonymous-reader shape alone. To show a field in full on a shared page, remove its masking rule or capability gate.

`@objectstack/types` adds `readShareLinkFieldShape`, `shapeSharedRecord`, `declaredShareLinkFieldShape` and `shareLinkOwnerOf`, and `buildShareLinkResolveAnswer` takes the shape as an optional fifth argument (omitted, the object's declarations alone shape the record). The masking rule's value transform (`maskFieldValue`, `MASK_CHAR`) now lives in `@objectstack/types`; `@objectstack/plugin-security` re-exports both. `@objectstack/core` adds `resolveUserSecurityContext` and `contextOfUserGrants` (moved from the security plugin's explainer, which re-exports it). `registerShareLinkRoutes` takes a `security` option, which `SharingServicePlugin` wires to the `security` service.

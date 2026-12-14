---
'@objectstack/types': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/runtime': patch
---

fix(share-links): a public share link serves no more than its owner may read, shaped for an anonymous reader

Clause-②: yes
Metadata-protocol: none

The record a public share link serves (`GET /share-links/TOKEN/resolve`), and the conversation messages a conversation link exposes (`GET /share-links/TOKEN/messages`), are served in one field shape on both mounts of those routes:

- no field the link's owner may not read, judged when the link is redeemed;
- shaped as for a reader who holds no permission set and no capability: a field with a `maskingRule` is served masked, and a field gated by `requiredPermissions` is not served, whatever the owner holds;
- the link's `redactFields` still narrow it further.

Which links serve does not change. The owner cap holds for every owner the server finds: an owner who may no longer read the object may read none of its fields, so the link still answers but serves no field of the record. The owner is judged in the organization the link belongs to, which is the shared record's, under the membership rule a session's organization is held to: the owner is judged in that organization only while a current membership there backs them, so a link whose owner is not, or is no longer, a member of its organization serves no field, whatever the owner holds in another organization. A link that carries no organization judges its owner with no organization: the membership rule is not asked there, and only the owner's sets that hold outside any organization (baseline and default sets) count. A link whose owner cannot be found (it names none, or the user no longer exists) keeps serving, in the anonymous-reader shape alone. Where the verdicts the answer is shaped by cannot be read, the answer serves no field. To show a field in full on a shared page, remove its masking rule or capability gate.

**Upgrade:** a link minted on a record of an organization in which its owner holds no grant (for example under the `group` posture, by a member whose grants are held in another organization) now answers with no field of the record. A link whose owner is no longer a member of the record's organization answers with no field of the record as well. To have such a link serve the record's fields, its owner must be a member of the record's organization holding read on the object there.

`@objectstack/types` adds `readShareLinkFieldShape`, `shapeSharedRecord`, `declaredShareLinkFieldShape`, `shareLinkNoFieldShape` and `shareLinkOwnerOf`, and `buildShareLinkResolveAnswer` takes the shape as an optional fifth argument (omitted, the object's declarations alone shape the record). The masking rule's value transform (`maskFieldValue`, `MASK_CHAR`) now lives in `@objectstack/types`; `@objectstack/plugin-security` re-exports both. `@objectstack/core` adds `resolveUserSecurityContext`, `resolveFoundUserSecurityContext` (`null` for a user id no `sys_user` row carries) and `contextOfUserGrants` (moved from the security plugin's explainer, which re-exports it). `registerShareLinkRoutes` takes a `security` option, which `SharingServicePlugin` wires to the `security` service.

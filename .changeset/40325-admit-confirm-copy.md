---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the 「直接加入组织」 (Add to Organization Directly) confirmation says joining leaves the address's verification state unchanged

Clause-②: no
Metadata-protocol: none

The confirmation of the invitation row action said the person's address stays unverified, which is wrong for an invitee whose address is already verified. It now says joining does not change the address's verification state (zh-CN 「加入后，对方邮箱的验证状态不会改变」), true for everyone it is offered to. Text only, in every locale bundle that carries it; the action does what it did before.

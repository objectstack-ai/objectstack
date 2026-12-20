---
'@objectstack/plugin-auth': patch
---

perf(plugin-auth): `GET /api/v1/auth/organization/list` takes three store rounds instead of four

Clause-②: no
Metadata-protocol: none

The auth adapter's list reads no longer ask the engine to compute formula fields, which better-auth never reads. The membership read behind the organization list computed the membership's record title, which reads the person through `user_id`, so every call paid one extra `sys_user` read between the membership read and the organization reads. The adapter now reads every declared column except formula fields on objects that declare one; objects without a formula field are read as before. The answer is unchanged: the same organizations, fields and order.

Other better-auth list reads of objects with a formula field (accounts, sessions, invitations, team members, verification and two-factor rows) skip the same computation. The session-by-token read is unchanged.

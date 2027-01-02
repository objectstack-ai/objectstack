---
"@objectstack/platform-objects": patch
"@objectstack/plugin-approvals": patch
"@objectstack/plugin-audit": patch
"@objectstack/plugin-security": patch
"@objectstack/plugin-sharing": patch
"@objectstack/service-automation": patch
"@objectstack/service-messaging": patch
"@objectstack/service-storage": patch
---

Help texts say what a field means instead of naming a column, a code key or a function

68 field and object help texts in the system objects still carried names from the code, such as `readScope`, `adminScope`, `resolveToken` or `refused_count`. They now say in words what the field holds, and name another field by the label it has on screen, in all eleven languages. The help of a position assignment's **Business Unit**, for example, now says which records the position reaches and what an empty value means. Three texts that described the system wrongly are corrected: who stores values in the encrypted value store, where an identity provider's OIDC secret is kept, and what the last-used time of a share link is for. Only displayed text changes.

Clause-②: no
Metadata-protocol: none

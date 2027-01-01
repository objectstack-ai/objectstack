---
"@objectstack/plugin-webhooks": patch
"@object-ui/app-shell": patch
"@object-ui/cli": patch
---

fix(webhooks): the Company list of a webhook leaves out the top unit of a group, and a refusal is in the writer's language

Clause-②: no
Metadata-protocol: none

- The Company field of Setup's webhook form lists the companies a webhook can be saved with. The top unit of a group, which the save refuses, is no longer in it. Where the server does not answer which units those are, the list is as before and the save still refuses.
- A webhook limited to a company on an object whose records belong to no company is refused in the language of the person who saves it, in all eleven platform languages. It was in English for everyone.
- The save asks the same question as the insert about whether an object's records belong to a company, so the two cannot drift apart.

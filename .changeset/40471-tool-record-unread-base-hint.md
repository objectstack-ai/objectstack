---
'@objectstack/lint': patch
---

fix(lint): the unread-base hint of `ai-tool-binding-target-unknown` reads right at the publish door

Clause-②: no
Metadata-protocol: none

When a tool record in an app's `.custom` pair names a target its package does not declare and the base app cannot be read, the finding is a warning, and its hint said "the artifact does not carry the base app". The publish door gives the same warning for a record saved in an environment whose base app is not installed, where there is no artifact. The hint now names both cases: the artifact does not carry the base app, or the environment has not installed it. Text only: no verdict changes.

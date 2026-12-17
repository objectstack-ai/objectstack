---
'@object-ui/i18n': patch
---

fix(studio): the Background tab's free-plan sentence no longer promises a trigger edit or a manual Test run

Clause-②: no
Metadata-protocol: none

When the host answers `free_plan`, the strip under "Not running in the background: the free plan has no background runs" used to say the trigger could still be set, an account bound and the agent run by hand in Test run. A host that answers `free_plan` may refuse those too (the cloud free plan refuses saving the agent and the test-panel run), so the sentence now says only what holds on every such host: background runs come with the paid plans, and after upgrading the switch on this tab turns them on (en and zh-CN, key `engine.agentBackground.reason.freePlan.body`). The title, the "See plans" button and the switch hint are unchanged.

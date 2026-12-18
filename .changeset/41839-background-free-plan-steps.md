---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the Background tab offers no step the free plan refuses or does not draw

Clause-②: no
Metadata-protocol: none

When the host answers `free_plan`, the "When it runs" card no longer offers "Change in the form" (a host that answers `free_plan` may refuse saving the agent; the cloud free plan does), and the "No account bound" empty state no longer points at a "Bind account" button the status strip does not draw. Under `free_plan` it says an account is bound after upgrading to a paid plan (new key `engine.agentBackground.account.noneHintFreePlan`, en and zh-CN). The same rule holds for every reason: the empty state names the Bind button only when the strip draws it (`no_account` for someone who may change the agent), and otherwise keeps the identity sentence alone. Every reason other than `free_plan` keeps the trigger card's edit link.

---
'@objectstack/plugin-approvals': patch
---

docs(plugin-approvals): a code comment names the method that resumes a waiting parent run

Clause-②: no
Metadata-protocol: none

The comment on what a decision reports when a parent flow fails named `SuspensionModule.bubbleToParent`. The method is `SubflowBubbleModule.bubbleToParent`, in `@objectstack/service-automation`. Behaviour is unchanged.

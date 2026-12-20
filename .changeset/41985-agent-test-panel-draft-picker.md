---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the agent test run offers the draft only while one is pending, and its hint names the AI assistant's draft

Clause-②: yes (widening)
Metadata-protocol: none

A customer agent's "Test run" tab now shows the "Which version to run" choice only when the agent has a saved draft that is not yet published. With no draft pending, the tab shows no choice and the run uses the published version. Before, the tab always offered the draft, and picking it with no draft pending was refused by the run route as `draft_not_found`.

A person's Save on an agent publishes at once, so a pending agent draft is one the AI assistant (the Studio copilot or an MCP client) saved. The hint under the choice now says so ("Tries the draft the AI assistant saved; preview only, nothing is written." / 「试的是 AI 助手保存的草稿，只预览，不写入。」) instead of asking the person to press a 「保存草稿」 / "save the draft" button the page no longer has.

What widens: `MetadataPreviewProps` gains an optional `hasDraft` field, reachable from `@object-ui/app-shell`'s entry through the exported type `MetadataPreview`; additive. The field says whether the item has a saved draft pending publish. The metadata edit page passes it; a host that does not pass it gets no draft choice in the agent test run. No metadata changed. Nothing to migrate.

# Release notes for two readers — Reference

One Markdown file per version, which `releaseNotesPath` names in
`objectstack.manifest.json`. The Console shows it beside the version. Write a
part for each reader, in every language you support:

- `administrators`: decides on the update and carries it out, in the Console.
- `developers`: extends the app and runs commands. Every step with a command
  (the backfill, `os migrate`) goes here: under `administrators` the check
  warns about a code block and about `os`, `npx`, `npm` or `pnpm` in backticks.

```md
<!-- notes:administrators en -->
### For administrators
Contracts are approved before they are signed. Decide who approves them before
you update.

<!-- notes:developers en -->
### For developers
1. Run `os migrate plan` on a copy of the data.

<!-- notes:administrators zh-Hans
合同先审批，再签署。升级前，请先定好审批人。
-->

<!-- notes:developers zh-Hans
1. 先在数据副本上运行 `os migrate plan`。
-->
```

- The main language stays open. Each translation is a hidden block, closed by
  `-->` on a line of its own.
- ⛔ Never write `-->` inside a hidden block: the comment ends there and the
  rest shows. For an arrow write `→`.
- `os validate` and `os package publish` check the file.

Text for both readers, what the Console shows, older systems:
https://objectstack.ai/docs/deployment/marketplace-handbook#release-notes-for-two-readers

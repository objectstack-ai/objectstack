---
'@objectstack/skills': patch
---

fix(skills): the published skills package no longer carries each skill's `evals/` directory

Clause-②: no
Metadata-protocol: none

`@objectstack/skills` shipped every skill's `evals/` directory: the cases the maintainers score a skill with, each holding its expected answer and the spellings an answer must not contain. No agent loads them, and the eval runner itself withholds the directory from the skill it grades, so an installed skill held a folder the measured skill never had. From this release `dist/skills/` is the repository's `skills/**` without `skills/SKILL_NAME/evals/**`.

- **What you see after an upgrade.** Re-running the sync (`npx skills@1.7.2 experimental_sync --agent claude-code --copy -y`) or `os skills` installs skills with no `evals/` directory. Every `SKILL.md`, `references/`, `rules/`, `guides/` and `contracts/` file is unchanged. An `evals/` directory a previous install left in your agent's skills directory is safe to delete.
- **Nothing reads them.** No `SKILL.md` points into `evals/`, and the CLI, the scaffolder and the MCP server read nothing from it.
- **The `next` channel is unchanged.** `npx skills add objectstack-ai/objectstack/skills` copies each skill's directory from the repository's `main`, `evals/` included.
- **The build proves it.** The package's copy step compares `dist/skills/**` to `skills/**` minus those directories, file for file and byte for byte, and refuses a tree that holds a file under a skill's `evals/`; `prepublishOnly` runs the same comparison.

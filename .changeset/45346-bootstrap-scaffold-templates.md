---
'@objectstack/skills': patch
---

docs(skills): the platform skill's project setup guide names both `create-objectstack` templates and the right default

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/bootstrap.md`

The "Scaffolding Command" section said `blank` was the default and the only template, so an agent asked for an empty project ran the plain command and got the `starter` template's companies, contacts and help articles. The section now names both templates and what each holds, and shows `npx create-objectstack my-app -t blank` for an empty project. It also says that a run on a terminal asks for the template and the languages unless `-t` and `--locale` answer them, that a run with no terminal asks nothing and takes `starter` and all languages, and that a run with no name uses the current directory and its name. The section had said that naming the project skips the questions and that a run with no name asks for one; neither is true.

Two things are gone from the section. The list of retired template names: the scaffolder refuses each of them by name and lists the available ones. And the mention of `exportsOf`: the config hands two of its `src/*/index.ts` files to the stack without it, and the scaffolded `AGENTS.md`, which the section points to, explains it. Nothing an author can write changes.

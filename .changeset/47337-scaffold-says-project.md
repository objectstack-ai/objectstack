---
"create-objectstack": patch
---

fix(create-objectstack): the scaffolder calls the folder it makes a project, says why a namespace was shortened, and the Blank project's first commands leave no warning

Clause-②: no
Metadata-protocol: none

Who sees it: a developer who runs `npm create objectstack`.

- **Wording.** The help text, the heading, the summary line, the success line and the project's README say "project" where they said "environment". A script that waits for `Environment created!` should wait for `Project created!`.
- **Shortened namespace.** A name whose namespace is over the limit, such as `nu-interactive`, now prints one line under `Namespace` with the limit and the remedy: a shorter project name is kept whole. The namespace itself is unchanged.
- **Blank project.** The README's first block and the closing summary add `objectstack generate view` as the third command, so `objectstack validate` prints no warning after them.

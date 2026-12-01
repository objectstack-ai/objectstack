---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/rest': patch
'@objectstack/cli': patch
---

docs: README links and the `os test` error point at the platform reference tables' new home

Clause-②: no
Metadata-protocol: none

The platform and wire-contract reference tables (kernel, api, qa and six others) are no longer pages on objectstack.ai. They are published as markdown in the repository, under `packages/spec/docs/references/`. The "API Reference" links in the `@objectstack/core`, `@objectstack/runtime` and `@objectstack/rest` READMEs now open those folders directly, without the redirect hop. When `os test` refuses a file that is not a valid Quality Protocol suite, its `Reference:` line now names the suite table's URL, `packages/spec/docs/references/qa/testing.md` on GitHub. Before, it named a docs file that no longer exists. Nothing an author can write changed.

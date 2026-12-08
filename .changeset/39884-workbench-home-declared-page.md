---
'@objectstack/platform-objects': patch
'@objectstack/workbench': patch
'@object-ui/app-shell': patch
---

feat(workbench): the workbench home is a served page of registered blocks

Clause-②: yes (widening)
Metadata-protocol: none

- `@objectstack/platform-objects/pages` exports `WorkbenchHomePage` (`workbench_home`, `type: 'home'`, `kind: 'full'`): a `header` region with the greeting, ask-AI and apps blocks, and a `main` region with today, recent, start, drafts, activity and connect-assistant, in the default order. Its `label` carries a `pages.workbench_home` entry in every shipped locale.
- `@objectstack/workbench` registers the page beside the workbench app, so it is served from `com.objectstack.workbench`.
- The console's workbench home (`workbench:home`) reads that page by name and draws its regions in order through the workbench's own block registry, from one shared reading. The default arrangement looks as it did; on a phone the apps block still sits right under the greeting. An environment that does not serve `workbench_home` (one that registers the workbench app without `WorkbenchAppPlugin`) draws the page-not-found state on the home instead of the sections.

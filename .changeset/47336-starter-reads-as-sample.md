---
"create-objectstack": patch
"@objectstack/example-starter": patch
---

fix(create-objectstack, example-starter): the Starter app no longer lists the platform's tasks and notes, and is named as a sample

Clause-②: no
Metadata-protocol: none

Who sees it: a developer who runs `npm create objectstack` and opens the Console, and an organization that installs the Starter from the marketplace.

- **Menu.** Tasks and Notes stood in the workbench's menu and a second time in the Starter app's. The Starter now lists its own companies, contacts, articles and overview; tasks and notes stay in the workbench.
- **Name.** The app, its package and its two permission sets read **Sample: Companies & Knowledge** (示例：客户与知识库) in place of **Starter** (入门应用), in all eleven languages. The template is still chosen as `starter`, and no API name changes.
- An existing project is not changed: its files were copied when it was made.

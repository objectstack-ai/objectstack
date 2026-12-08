---
'create-objectstack': patch
'@objectstack/cli': patch
'@objectstack/example-starter': patch
---

fix(create-objectstack, example-starter): the app a new project starts with is named Starter (入门应用), the same name as the platform's starter app

Clause-②: no
Metadata-protocol: none

Who sees it: a developer who runs `npm create objectstack` and opens the Console, and an organization that installs the platform's starter app.

- **Before:** the project's one app read **Main** (主应用, Haupt-App, Principal …) on the Workbench home and in the app switcher, while the same app installed from the platform's starter package read **Starter** (起步应用). One app had two names.
- **Now:** both read **Starter** in English and **入门应用** in Simplified Chinese, with matching wording in the other nine languages, and both carry the same description. The starter's own labels change too in Chinese and in several other languages, to shorter words that fit under a Workbench tile. A test holds the two equal, so they cannot drift again.
- A new project's app is named `NAMESPACE_starter_app` (was `NAMESPACE_main_app`); `os init` writes the same name. The file stays `src/apps/main.app.ts`. Projects already scaffolded keep their own files: nothing in an existing project changes.
- The starter package keeps its id and its app keeps the name `biz_app`. An environment that already installed it shows the new label once it upgrades the package.

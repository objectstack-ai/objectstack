---
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): on a deployment started from a code project, Studio says a package it creates lives in this database and leaves through `os package export`

Clause-②: yes (widening)
Metadata-protocol: none

A developer running `os dev` (or `os start` / `os serve`) in a project could create a package in Studio and build objects and apps in it with nothing saying where that work lives. It is stored in this deployment's database only: it is not in the project's `src/`, not in the `os build` artifact, and it reaches another deployment only through `os package export`. The developer found out when the deploy came up without it.

Studio now says so in one persistent line, in two places: the New package dialog, and the header of a package's Overview page for a package created in Studio. A package that comes from the project's source, or from the marketplace, shows no line. On a hosted environment the package is the deliverable, and nothing is shown.

The Console learns which deployment it is on from a new top-level field of `GET /api/v1/runtime/config`, `codeProject: boolean`. `RuntimeConfigPlugin` serves it from what the boot did, not from an option: the CLI's serve boot registers the `deployment.code-project` kernel service (`CODE_PROJECT_SERVICE`, exported from `@objectstack/cloud-connection` with `isCodeProjectDeployment`) when the project's `objectstack.config.ts` takes part in the boot and the boot is not the cloud distribution's host kernel. Every other boot, and every runtime older than this release, serves no `true`, and the Console then shows nothing. A host policy hook (`resolveFeatures`) cannot set it.

The new sentence is the `preview.changes.packageEnvironment` key, in every shipped locale; the command is always the literal `os package export`. No metadata changed. Nothing to migrate.

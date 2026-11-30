---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
---

fix(lint): the metadata save door judges a translation's app and navigation keys against the apps the environment serves

Clause-②: yes (widening)
Metadata-protocol: none

A `translation` item saved (active) or published over the metadata API now has its `apps.APP` and `apps.APP.navigation.ID` keys judged at the runtime publish gate. A key naming an app the environment does not serve, or a navigation item the served app does not have, comes back as a `translation-target-unknown` advisory (severity `warning`) on the save and publish answer. Before, the gate carried no apps, so the family was not judged at all: such an item saved with no word while `os validate` refused the same key.

Never a refusal: every finding on a translation write is an advisory, never a 422, and no write accepted before is refused now. `os validate` keeps reporting the same key at `error`.

The apps are the served ones: the registry's apps and the stored app rows, each with every navigation contribution folded in, the same answer `GET /meta/app` gives. So a translation of a platform app's item resolves exactly when the deployment serves that app, and a translation naming an app this deployment does not serve (Studio, in a stock boot) is reported, since nothing reads its key. A package publish judges a translation against the app drafts in the same batch.

Only a translation write reads the apps: `runRuntimeAuthoringRules` (`@objectstack/lint/runtime`) and `evaluateRuntimeAuthoringGate` take them as a new optional `servedApps` argument, an additive widening of what those functions accept, and a batch collects its app drafts only when it carries a translation draft. Every other write type is judged exactly as before.

Still not judged at the door, as before: views, sections, tabs, related lists, actions, dashboards, forms, pages, picklists, positions, reports, mappings, flows, hooks, and books (the implicit per-package book is named by a package id the snapshot never sees).

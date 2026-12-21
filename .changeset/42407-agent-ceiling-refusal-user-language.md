---
'@objectstack/plugin-security': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
---

fix(security,console): a refused permission-set save reads in the admin's language and names the object by its translated label

Clause-②: no
Metadata-protocol: none

When an administrator saves a permission set that an AI service account holds with View All, Modify All or another item above the agent ceiling, the save is refused. Before, the Setup and Studio access editors showed the refusal's English diagnostic sentence even when the server had sent the sentence in the administrator's language, and that sentence named each object by its base label (for example "Case" where the object reads 工单 in Chinese).

The editors now show the refusal's `userMessage` when the server sent one, and fall back to the diagnostic message otherwise. The metadata client keeps a refusal's `userMessage` on the error it throws (`MetadataError.userMessage`), from both the dispatcher's envelope and the REST door's flat body. The agent-ceiling refusal, on the permission-set door and on the adjustment door of an app's set, names each object by its label in the request's locale, read through the deployment's translations as the metadata route reads them, and falls back to the declared label. English reads as before. Nothing to migrate.

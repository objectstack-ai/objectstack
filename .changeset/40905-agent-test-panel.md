---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): a customer agent's page gets a test-run panel and a run history

Clause-②: no
Metadata-protocol: none

An administrator who can author metadata (`manage_metadata`) now sees three tabs on the page of an agent built in a customer package: Overview (the summary as before), Test run and Runs. The panels call the run routes `@objectstack/spec` declares in `api/ai-agent-run.zod.ts`.

- **Test run.** Pick a record of the object the agent's `writeBack` names (type its id or choose it), and run the agent on it. The panel opens on "preview only"; turning that off shows which field will be overwritten before the button reads "Run and write". Choosing the draft runs the saved draft, preview only, with the switch locked. The result shows the reply and where it was written, or why the run failed (a refused write leaves the record unchanged), or, for a request refused before the model call, the reason in words. An answer the panel cannot read as either (a gateway timeout, a server error) is shown as "outcome unknown", with a button to the Runs tab: the model may have been called and the record written, so check there before running again.
- **Runs.** Who ran the agent, on which record, which version, what it wrote and how long it took, newest first, filterable by written, preview and failed; a failed row shows why. A list never shows a reply or record content.
- **No AI service.** When the deployment serves no AI (the open edition's default), both tabs say so as soon as they open and the run button is greyed.
- **No write-back field.** The panel asks for one first; such an agent cannot be test-run, not even as a preview.

"Try in chat" is now drawn only for the platform agents (`ask`, `build`), since chat does not offer a customer agent. No prop or metadata changed. Nothing to migrate.

---
'@objectstack/service-automation': minor
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(service-automation,metadata-protocol)!: a flow credential belongs to one flow of one package

Clause-②: yes (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: registered flow-credential-of-a-shared-flow-name-saved-again -->

**BREAKING** for a flow whose name two or more packages hold. A flow whose name another package uses got no working webhook. A flow credential (the secret of an inbound webhook, or the signing secret of an `http` step) now belongs to one flow of one package. No switch restores the old behaviour.

Who has to act: every flow whose name two or more packages hold at the first boot after the upgrade, a disabled package included, when its credential was saved before. So too a flow whose name a package that has since been removed held when the credential was saved. **Save the credential again**, on each package's flow that uses one; for an installed package's flow, save it in its customization package. Save it empty where the flow needs none. While two or more packages hold the name, `os migrate stored-references bind` can also give a refused credential that names no package to one of them, but saving it again is preferred, and is the only way for any other; the command's help says what to check first, and its prompt now names the flow and its audit row says who ran it.

How to find them: every boot logs one warning per such flow, starting `[Automation] flow 'NAME' of package`, until its credential is saved again. Uninstalling one of the two packages does not settle it.

What you see until then:

| Where | Before | After |
|:--|:--|:--|
| A post to the flow's webhook | Not working: often `401` | `503 SERVICE_UNAVAILABLE`, and a warning in the log |
| An `http` step with a signing secret | The request was sent | The request is not sent and the run fails, naming the flow |
| Saving or publishing the flow without the credential | Saved | `409 RESOURCE_CONFLICT`, asking to save the credential again |

A flow whose name one package holds at that first boot keeps its credential, also when another package takes the name later. If its package was not loaded at that boot, or another package has a draft of a flow of that name, a warning says so: save the credential once to keep it in that case. The same goes for a stored flow that names no package and holds the name alone, but no warning says so: save its credential once too. If a package you have since removed once held the name too, save the credential once to be sure it is the right one. The first boot leaves the record `flow-credential-owners` in `sys_migration`.

Unchanged: a flow whose name one package holds, and a webhook secret named by `secretRef`. The upgrade deletes no credential.

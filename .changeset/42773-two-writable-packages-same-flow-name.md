---
'@objectstack/metadata-protocol': patch
'@objectstack/service-automation': patch
---

fix(service-automation,metadata-protocol)!: two writable packages' flows of one name both run

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered flow-by-name-read-shared-or-unreachable-refused) the same prescription for a shared flow name: address the flow by its namespace, or declare a dependency on the package that holds it; this change makes two writable packages count as the two holders the entry describes, and removes or renames no authorable key and rewrites no stored row -->

**BREAKING** accept-set narrowing of a flow name that two writable packages each hold and no installed package ships. When two writable packages each saved a flow of one name, both saves answered 200 but only one flow ran: the one saved last, or after a reload another one. Now both run, each on its own triggers and with its own run history, as two installed packages' flows already do (ADR-0150 D3 to D5). No switch restores the old behaviour.

FROM → TO, for such a name:

| Where the name is used | Before | After |
|:--|:--|:--|
| A record change or a schedule both flows start on | One flow ran | Both run |
| `/api/v1/automation/NAME`: `trigger`, `runs`, `toggle`, `clone` | Answered for the one flow that was armed | `409 RESOURCE_CONFLICT` naming both packages |
| A `subflow` or `map` step, or a flow action, of a package holding the name | Ran the one flow that was armed | Runs its own package's flow |
| The same, of a package that depends on exactly one of the two | Ran the one flow that was armed | Runs that package's flow |
| The same, of a package that depends on neither or on both, or of no package | Ran the one flow that was armed | Refused, naming both packages |

What to do:

- Check that both flows are wanted. The one that never ran now starts. Delete it, or set its `status` to `obsolete`, if it is not.
- Look for a flow left by a package that is no longer installed: it holds the name too, so beside another package's flow both run and the bare name is refused. It takes no save, so its `status` cannot be changed; `DELETE /api/v1/meta/flow/NAME?package=PACKAGE_ID` removes it.
- Call the API by the package: `/api/v1/automation/NAMESPACE/NAME/trigger`. Two packages that declare no namespace have no such address, so rename one of the two flows.
- Declare a dependency on the package whose flow is meant, where the calling package has none. Where it depends on both, rename one of the two flows.

Also fixed for a stored flow whose name a second package takes later:

- It keeps its run history. The history moved to whichever package sorts first by id.
- A run paused before that resumes after a restart. The run was stored without its package, so it resumed on no flow. A run stored by an earlier version resumes too: the first boot after the upgrade records its package while one package holds the name. Where two already do, it resumes on the flow whose definition it started on. If that definition was edited since, or both packages hold an identical one, the run is refused and never resumed on a guess: an approval answers `409 RESUME_TARGET_LOST`, and an administrator can recall the request.
- A paused run resumes on the version it started on. Beside a second package's flow of the name, it resumed on the edited one.

Also fixed: when moving a flow's draft into a package fails and is undone, the package's live flow keeps its credential.

A name one package holds is unchanged.

---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the flow debugger checks the start condition, and Advanced JSON follows the selected step

Clause-②: yes (widening)
Metadata-protocol: none

Additive only: `@object-ui/i18n` gains six Studio texts in English and Chinese (`engine.flowSim.runAnyway`, `engine.flowSim.status.notStarted` and the four `engine.flowSim.note.startCondition*` notes), and no existing key or text changes.

- The Debug run in the flow designer passed the start step through, so a flow that starts only when `amount > 200` ran every step with an amount of 50 and read "ok". It now evaluates the start condition first, as the server does. When the condition is false the run stops at the start, reads "would not start" and names the condition. When the condition cannot be evaluated the run stops there with the reason. "Run anyway" walks the steps past the condition, for that run only.
- Text left unfinished in a step's Advanced (JSON) box stayed in the box when another step was selected, and completing it there saved it on that step. The box now shows the selected step's own JSON.

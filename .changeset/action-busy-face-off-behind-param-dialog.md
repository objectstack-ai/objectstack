---
'@object-ui/core': patch
'@object-ui/components': patch
---

fix(ui): an action button no longer spins behind its param dialog before anything is sent

Clause-②: yes (widening)
Metadata-protocol: none

An action that collects params first (Setup › API keys › Create key asks for a name and an expiry) showed its button spinning and disabled while the param dialog was open, before any request had gone out. `action:button`, `action:icon` and the `action:menu` trigger now stay idle while the param dialog waits on the person, show busy once the collected values are sent, and end it when the request answers, as before. A cancelled dialog leaves the button idle, and a refusal the dialog shows beside the values turns the busy state off again while the dialog stays open. A second press while the dialog is open is still ignored.

`@object-ui/core` adds `ActionRunner.onParamDialog(action, listener)`: it calls `listener(true)` when the dispatch of that very `ActionDef` object opens its param dialog, `listener(false)` when the collected values go out, and `listener(true)` again when a refused run hands the open dialog back; it returns a function that removes the listener. A custom surface that draws its own busy state around `execute` can use it beside `onResultDialogOpen`. No metadata changed. Nothing to migrate.

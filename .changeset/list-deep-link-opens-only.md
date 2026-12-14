---
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/app-shell': minor
'@object-ui/types': minor
'@objectstack/spec': minor
---

fix(console): the list deep link follows the page-address rule: an address opens a dialog or a confirmation, never runs an action directly

Clause-②: yes (widening)
Metadata-protocol: semantic

- **A nav entry's `runAction` opens the action's dialog or confirmation on arrival.** Landing on an object list whose address names one of its toolbar actions (`?runAction=NAME`, which a nav `runAction` writes) opens what a press would put in front of the person first: the action's parameter dialog or its confirmation. The person still fills in the dialog or confirms, and cancelling runs nothing. An action that asks nothing first (no `params` and no `confirmText`) is not run and nothing opens; the list draws as usual, and a development build says on the console that the link opens nothing. A disabled or hidden action, and a name no toolbar action carries, open nothing. The environment list's create link is unchanged in what a person sees: the create action asks for a name, so its dialog opens as before. To keep a link that lands on an action, give the action a `confirmText` or its `params`.
- `@objectstack/spec`, `@object-ui/types`: the `runAction` description and its docs say what it does: it opens the action's dialog or confirmation on arrival.
- `@object-ui/components`: the `autoTrigger` flag that `action:button`, `action:icon` and `action:menu` consume now opens only. Each renderer builds the payload a click would hand to `execute` and executes it only when `addressOpens` answers true for that payload: `asksBeforeRunning` from core, counting the parameter dialog only when the runner has a param collection handler to show it. A host `onClick` callback is never called from the flag, and a disabled action does not open (it opens once if it becomes enabled while the flag is still set). A click is unchanged.
- `@object-ui/core`: exports `asksBeforeRunning(action)`, the runner's own test for whether `execute` asks before it runs (a confirmation, or a parameter dialog), and adds `ActionRunner.hasParamCollectionHandler()`.

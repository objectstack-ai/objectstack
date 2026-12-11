---
'@object-ui/core': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

fix(console): the list deep link follows the page-address rule: an address opens a dialog or a confirmation, never runs an action directly

- **An object list's `?runAction=NAME` opens, it does not run.** Landing on a list whose address names one of its toolbar actions opens what a press would put in front of the person first: the action's parameter dialog or its confirmation. The person still fills in the dialog or confirms, and cancelling runs nothing. An action that asks nothing first (no `params` and no `confirmText`) is not run and nothing opens; the list draws as usual. A disabled or hidden action, and a name no toolbar action carries, open nothing. The environment list's create link is unchanged in what a person sees: the create action asks for a name, so its dialog opens as before.
- `@object-ui/components`: the `autoTrigger` flag that `action:button`, `action:icon` and `action:menu` consume now opens only. Each renderer builds the payload a click would hand to `execute` and executes it only when `asksBeforeRunning` answers true for that payload; a host `onClick` callback is never called from it, and a disabled action does not open (it opens once if it becomes enabled while the flag is still set). A click is unchanged.
- `@object-ui/core`: exports `asksBeforeRunning(action)`, the runner's own test for whether `execute` asks before it runs (a confirmation, or a parameter dialog).

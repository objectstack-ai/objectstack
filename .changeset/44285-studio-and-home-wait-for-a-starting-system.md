---
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
---

fix(ui): Studio waits while the system wakes up, and Home says why its page stays empty

Clause-②: yes (widening)
Metadata-protocol: none

An open page already waited out a system that is still starting, everywhere the data adapter reads. Two places did not follow:

- **Studio.** The console's own metadata client sent its requests past the adapter, so Studio showed a load error at once. Its reads now wait and are sent again for up to 60 seconds, and the console's connection notice is drawn in Studio: "Waking up your system" after 10 seconds, then the failure with Retry. A save, a publish or a delete is still sent once and never again by itself.
- **Home, and the documentation portal on a phone.** Their reads waited in silence. The same notice is drawn there now, and it also names a lost server connection, which Home's bar never did.

Retry, once the system answers, now has metadata read again as well as records: the app list on Home, Studio's menu and rails, and an item or a list page whose current load had failed, also in a tab that was open before the pause. The item page and Studio's two Access pages do not read an item again under an unsaved edit: they wait until it is saved or dropped. While an item's load has failed, its page no longer shows the item that was open before it, so a save there cannot write that one.

**One public member is added.** `ObjectStackAdapter.sendRequest(transport, input, init)` sends one request of the host's own, through the host's own fetch, with the adapter's wait and connection state. It was private before. Before the first `connect()` it sends a read once and moves no state. An abort carried by a `Request` ends the wait as one in `init` does. Nothing else on the adapter changes, and a host that does not call it sees no difference.

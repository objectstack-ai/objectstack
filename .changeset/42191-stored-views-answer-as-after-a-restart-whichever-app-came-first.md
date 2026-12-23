---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: after an app is installed, enabled or uninstalled, every stored view reads as after a restart, whichever app was installed first and in whatever order the stored views are read

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the install and uninstall heal lays the stored view rows into the registry again in the running process, so each answers what the next restart already answered, and there is nothing for the ledger to convert -->

**BREAKING** for a reader of a stored view in the process that installed or uninstalled an app, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`), and nothing stored is changed. It completes this release's fixes for an uninstalled app's kept views, under the same rule: the process that installs or uninstalls an app answers what the next restart answers.

FROM, until the next list read of views, or until the next restart on a server that runs for one environment (its list read does not lay stored views into the registry): two installed apps ship a view of one name, and an administrator customized it without naming an app, so the customization belongs to the app installed first. Uninstalling the app installed second left the customization's lists and forms under the names only that app shipped answering nothing. Installing the second app left the customization's own lists and forms over the ones that app ships. TO, at once: each name answers as after a restart. The first is the shape this release's note on an uninstalled app's kept lists and forms names as not moved; it has moved.

FROM, for as long: where several stored views contest one name (a customized view's list, and a view stored under that list's name), an uninstall laid them again in the order the process first read them, where a restart lays them in the order the store returns them, so the name could answer another of them. TO: once the install's or uninstall's own reads of the store return, the name answers the stored view a restart answers. This release's note on a kept view under a name another app ships makes its answers depend on those two orders being the same; that condition now ends with the event's own reads. The other line of that note about a list read has moved too: a stored view bound to an app, under a view name another installed app ships, is laid once the uninstall of that other app has read the store, where the other app was installed after the stored view's. It no longer waits for the next list read of views. Until those reads return, a name that several stored views contest can answer another of them.

What it costs: on a server that holds a customized view an app shipped, each install, enable or uninstall of an app reads the stored views once more, after the event; events of one turn share the read. It is the list read's cached read, or, on a server that runs for one environment, the boot's read of every active metadata row, because only that read gives the order a restart lays them in. A metadata write that lands while the views are being laid makes the process read them again. If that read fails, the answers stay as the event left them, and the server log says so once, as an error, until such a read succeeds. A stored view that cannot be read is named in the same way, and the others are still laid.

Nothing to change in an app or a client. A caller that relied on an uninstalled second app's list name answering nothing, or on a customized list still answering under a name the app just installed ships, reads the restart's answer instead.

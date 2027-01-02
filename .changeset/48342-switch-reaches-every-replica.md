---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/service-automation': patch
'@objectstack/service-cluster': patch
---

fix(automation): a packaged flow or action switched off on one replica stops on every replica

Clause-②: yes (widening)
Metadata-protocol: none

- With several replicas over the redis cluster driver, switching a packaged flow or action off or on took effect only on the replica that served the request; the others kept the old state until they restarted. Every replica now follows within seconds, with no restart: a flow's trigger is unbound or armed there too, and a switched-off action answers `ACTION_DISABLED` there too.
- Each replica also reads the switches from the database again every 30 seconds, whether or not Redis is reachable, so a switch made during a Redis outage reaches every replica within 30 seconds of being made. When the connection returns, each replica reads them at once.
- One replica, or the in-process cluster driver, works as before: no message, no timer, no extra read.
- `@objectstack/core` exports `MetadataActivationClusterSync`, with its option and payload types, and the constants `METADATA_ACTIVATION_CLUSTER_CHANNEL` and `METADATA_ACTIVATION_REREAD_MS`. `AutomationEngine` has `attachFlowActivationPubSub()` and `resyncFlowActivationPubSub()`, and `ObjectQL` has `attachActionActivationPubSub()` and `resyncActionActivationPubSub()`; `MetadataClusterBridgePlugin` calls them.

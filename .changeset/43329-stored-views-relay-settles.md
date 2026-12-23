---
"@objectstack/metadata-protocol": patch
---

A customized view deleted or saved while an app is being installed, enabled or uninstalled keeps what the delete or save left

Clause-②: no
Metadata-protocol: none

After an install, enable or uninstall the server reads the stored views once more and lays them in the order a restart would. A delete or save whose transaction committed after that read was overtaken by it: the deleted view was served again, or the saved one with its old body, on a server run for an environment until the next restart. Now every delete and save of a view reported by the metadata doors stops the pass, and the views are read again.

One install, enable or uninstall reads the stored views five times at most. The fifth pass leaves out each view deleted since its read and lays each saved one with its new body, and one error line says that the limit was reached. Failures of that read are logged once each, however they alternate, until one succeeds.

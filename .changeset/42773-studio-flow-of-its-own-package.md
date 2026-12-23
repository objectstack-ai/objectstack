---
'@object-ui/app-shell': patch
---

fix(app-shell): the flow designer reads the open package's flow when another package holds a flow of the same name

Clause-②: yes (widening)
Metadata-protocol: none

Two packages may each hold a flow of one name, and the server then refuses the bare name. The flow designer now names the open flow's package: the Runs tab lists that package's runs, where it said the history was unavailable, and the status pill reads that package's flow, where it could show the other one's. New similar copies the open package's flow, where the server refused to say which one was meant. The exported `MetadataPreviewProps` gains an optional `packageId`, the package the open item belongs to.

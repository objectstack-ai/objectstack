---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(runtime): "Save as new" copies the flow its address names when two packages hold the name

Clause-②: yes (widening)
Metadata-protocol: none

When two packages each hold a flow of one name, `POST /api/v1/automation/NAMESPACE/NAME/clone` answered `409 RESOURCE_CONFLICT` and told the caller to address the flow by its package, which the caller had done. It now copies that package's own flow. Trigger, toggle, read and run history already worked at such an address.

- The copy lands where a copy of that package's flow lands: in the package's customization package when it ships the flow, or in the package that `package` names. A flow stored in a writable package still needs `package`.
- A target package that does not depend on the package shipping the source is still refused, and so is a taken name.
- A source that holds a credential is still refused, judged on the flow the address names.

The bare address of a shared name still answers `409`. It is now answered before the body is read, and it lists the packages in `details.candidates`, as the other bare addresses do. `PUT` and `DELETE` are unchanged.

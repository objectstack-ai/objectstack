---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
---

fix(security, runtime): the answer to "who may do what on this object" names permission sets and positions as Setup shows them, and a wrong object name says what to do next

Clause-②: yes (widening)
Metadata-protocol: none

Each permission-set row and each position row of `describeObjectAccess` (`ObjectAccessPermissionSet`, `ObjectAccessPosition`), and so of the `describe_object_access` tool on the MCP authoring door and in `createInProcessAuthoringRegistry`, now carries `label`: the name Setup's lists show the person who asked. It is the definition's own label, translated into the request's language by the translators `GET /meta/permission` and `GET /meta/position` use, and the machine name where a definition has no label. Before, a row carried only a machine name such as `aw_contract_desk_access`, so an assistant worded a name of its own that an administrator could not find in Setup. The machine names stay as they were, and two rows may share one label. Code that builds one of these two types itself adds `label`.

When the object name passed to `describe_object_access` is not an available object, the answer still says `registered: false`, and now also carries `hint`: a sentence that says so and tells the assistant to look the machine name up in the object list (`list_objects`, or `list_metadata_items` with type `object`) and ask again. It names no other object, so it discloses nothing the person may not read.

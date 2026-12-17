---
'@objectstack/skills': patch
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

docs(skills): objectstack-mcp-build answers a permission question with `describe_object_access`

Clause-②: no
Metadata-protocol: none

The objectstack-mcp-build skill now names `describe_object_access` among the MCP draft door's tools, and its description also triggers on a question about who may do what on an object ("who can delete accounts?", "can sales reps see contracts?"). A new closing section tells an assistant to call the tool on the first ask instead of answering from documentation or reading permission sets one by one; to answer from the `permissionSets` and `positions` rows, where a `baseline` set is held beside the positions and counts its row shows and two set rows of one name share one reach; and to say every part listed under `notRead` as not read, with its reason, never as no access. `record.allowed: false` with no `decidedBy` means the record was not found or the asker cannot read it.

Wording fix in the tool's description and in the `baseline` documentation of `ObjectAccessPermissionSet`: a `member` baseline set is held by every member who is not external. An external member holds the `external` baseline instead of the member baseline. Text only: no behaviour or type changes.

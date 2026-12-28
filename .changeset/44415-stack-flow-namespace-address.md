---
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/trigger-api': patch
---

fix(runtime): a flow a stack of several packages ships itself is reached at the stack's namespace address

Clause-②: yes (widening)
Metadata-protocol: none

A stack made of several packages can also hold flows of its own, beside the ones its packages declare. The namespace address of such a flow answered `404`, or `409` when one of the stack's packages uses the same namespace. Once another app shipped a flow of the same name, the bare address answered `409` too, and no address reached the stack's flow.

The flow is now reached at the namespace its stack declares, before and after a package of another namespace holds the name, and after a restart:

- `/api/v1/automation/NAMESPACE/FLOW`, with its `trigger`, `toggle` and `runs` addresses, and `/api/v1/automation/trigger/NAMESPACE/FLOW`;
- the inbound hook, `/api/v1/automation/hooks/NAMESPACE/FLOW/HOOK_ID`;
- the connection address of a connector the stack holds itself, `/api/v1/automation/connectors/NAMESPACE/CONNECTOR/connection`.

A name that a package of the same namespace holds stays that package's. Where a start finds one name in the stack and in a separate package of its namespace, these addresses go on serving the package's flow or connector as before, and refuse as before while that package is disabled; rename one of the two to reach both.

A caller of a flow by its bare name can move to the namespace address at any time. The bare address keeps its answers: it reaches the flow while one package holds the name, and answers `409` naming the holders when more than one does. When a stack's own id also names one of its packages, that package's namespace is the address.

Widened published surface: the schema registry of `@objectstack/objectql` gains the read-only method `getNamespaceAddressOwners(namespace, item?)`, which answers the packages of the namespace and then each such stack that declares it; asked for one item (`{ type, name }`), it leaves the stacks out where a package of the namespace holds that name. `getNamespaceOwners`, which the install rules read, is unchanged.

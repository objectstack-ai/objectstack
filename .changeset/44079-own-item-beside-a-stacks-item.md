---
"@objectstack/metadata-protocol": patch
"@objectstack/objectql": patch
"@objectstack/spec": patch
---

fix(metadata-protocol)!: a package may save its own item under a name a stack of another namespace uses

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered stored-row-of-an-unrelated-package-is-its-own-item) the entry gives the prescription for a name two unrelated packages hold: name the package; this change makes a stack that holds the item itself one of the two, and corrects the entry to say so -->

**BREAKING** accept-set narrowing of a request that names no package, where two hold one name: a stack of several packages, which keeps the item on its own top level and not in one of its packages, and a package of another namespace. Such a request is refused where it answered. No switch restores the old behaviour. The fix is to name the package, as shown below.

A stack of several packages can keep items on its own top level, beside its packages. When such an item used a name, saving an item of that name in a package of another namespace was refused with `NOT_OVERRIDABLE`: the server took the new item for a change to the stack's item. Beside an item of an ordinary package, the same save was accepted.

The save is now accepted, and each item stays in its own package. The package can also publish, roll back and delete its item. This covers flows, object hooks, webhooks, import mappings, connectors, apps, pages, datasets, analytics cubes, books, tools, skills, agents, context packs and knowledge sources. Actions are left out of this change (see below).

**Items saved earlier come back.** A package may have saved an item before the stack started to use its name. The upgrade of the stack hid that item, and this release serves it again beside the stack's:

- A flow of the package runs again, on its own triggers, and its inbound hook takes requests again. Its connector can be used again.
- Check that both are wanted. If not, delete the package's: `DELETE /api/v1/meta/TYPE/NAME?package=PACKAGE`.

FROM → TO, for a request that names no package while both hold the name. Before, this could only happen where the package's item was saved first:

| Request | Before | After |
|:--|:--|:--|
| `GET /api/v1/meta/TYPE/NAME`, `/layers`, `/published` | The stack's item | `409 RESOURCE_CONFLICT`, naming both packages |
| The same, for a draft | The package's draft | `409`, naming both |
| `/history` and `/diff` of a flow, webhook, mapping, dataset, connector, tool, skill, agent, context pack or knowledge source | The history of the package's item | `409`, naming both |
| `DELETE` of an app, page, dataset, book, tool, skill, context pack or knowledge source, or of its draft | Removed the package's item, or its draft | `409`, naming both. Nothing is removed |
| `/api/v1/automation/FLOW`, with its `trigger`, `runs` and `toggle` addresses | The stack's flow | `409`, naming both |
| `/api/v1/automation/connectors/CONNECTOR/connection` | The stack's connector | `409`, naming both |
| The inbound hook `/api/v1/automation/hooks/FLOW/HOOK_ID` | The stack's flow | `401 INVALID_SIGNATURE` for every caller |

What to do:

- On `/api/v1/meta`, add `?package=`: the stack's own id for the stack's item, the package's id for the other. `/published` takes no package: read the item itself instead.
- Move a caller of a flow, a connector or an inbound hook to the address with the namespace: the one the stack declares for the stack's, the package's own for the other. These are `/api/v1/automation/NAMESPACE/FLOW/trigger`, `/api/v1/automation/connectors/NAMESPACE/CONNECTOR/connection` and `/api/v1/automation/hooks/NAMESPACE/FLOW/HOOK_ID`. They work while one package holds the name too, so a caller can move before the upgrade of the stack or the save that brings the second one. An inbound hook is the one to move first: its sender sees only the `401`.

Two kinds of item are saved but do not run beside another package's item of the name, whether a stack or an ordinary package holds that one. A saved object hook of the second package does not run at all (#45058), and an outgoing webhook sends only until the server restarts (#45059). Give these a name of their own.

Still refused: a package in the stack's own namespace, a package or a stack with no namespace, the stack's own customization package, and, for types that can be customized, a package that depends on the stack. Permission sets and actions are judged as before, and so are dashboards, reports, email templates, jobs and the types that cannot be created on a running server.

**Actions are left out of this change.** A save of an action in a package of another namespace, under a name a stack holds, keeps today's refusal (`NOT_OVERRIDABLE`), as a permission set does. A stack's own action has no namespace address until #44492 builds it, so, were its item admitted beside the other's, a bare call of the stack's action would move from a run to `409` with no address to go to. Actions follow once #44492 gives them the address.

`@objectstack/objectql`: `SchemaRegistry#residualOwnerNamespaceOf(id)` reads the namespace a stack declares for the items it holds itself. Keep `@objectstack/objectql` and `@objectstack/metadata-protocol` at the same release: beside an older registry without the method, the save is refused as before.

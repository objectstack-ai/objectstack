---
'@objectstack/skills': patch
---

docs(skills): six more examples of objectstack-automation are type-checked, and one stale pointer is corrected

Clause-②: no
Metadata-protocol: none

The fenced TypeScript examples of `objectstack-automation` are what an agent copies when it declares a connector, a callback flow or an approval. Six of them were checked by nothing; they now compile against `@objectstack/spec` in the example check:

- **`references/integration-recipes.md`.** Recipes 1 to 3 (an OpenAPI document, a remote MCP server, a plain REST API) carry their own import. Recipe 6's two grant-bearing `auth` values are one list typed `Connector['auth'][]`, so a renamed key or an unknown `vendor` is a compile error.
- **`references/state-machines-and-approvals.md`.** The send-back nodes and edges are two lists typed `FlowNode[]` and `FlowEdge[]`. The three dynamic-approver examples are constants typed `ApprovalNodeApprover` and `ApprovalNodeConfig`, so `resolveAs`, `behavior` and `onEmptyApprovers` are checked against the approval contract.

One correction: recipe 3 pointed at "objectstack-ai § Actions as AI Tools", a heading that skill no longer has. It now names the section that exists, "Actions and flows as AI tools".

Each file is the size it was: the imports and marks are paid for inside the same file by cutting text another section of the skill already carries, and by code indentation. Two example labels are shorter (`'GitHub MCP'`, `'Stripe balance sync'`). Nothing an author can write changes.

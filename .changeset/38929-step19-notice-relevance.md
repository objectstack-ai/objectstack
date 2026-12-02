---
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(spec,cli): `os migrate meta --from 18` proves the protocol-19 notices a stack has no surface for absent, and says why when it cannot

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `MigrationChainResult` (`@objectstack/spec/migrations`) gains the optional member `unanswered` — `{ todos, unread }`, the entries whose relevance question the chain could not answer and what it could not read (`plugins`, `devPlugins`, `tiers`, a key whose value is not a list or a map, an unreadable manifest or package body). It moves nothing off any list; it only says why. `os migrate meta --json` emits it, under the same name, when a question stayed open; otherwise the payload is unchanged.

Most protocol-19 semantic entries whose surface is metadata authored under top-level stack keys now carry a `relevantWhen` question naming each key it can be written under, nested sites included (an action an object carries inline counts under `objects`). On a stack that declares none of them, the chain proves the entry absent, and `os migrate meta` counts it rather than listing it (`--all` lists it). The rule: a surface that a stored copy of the same metadata also meets still takes a question, since the proof covers the stack the command loads and never what a deployment stores. An entry stays listed to every stack when its surface is host code, a deployment's own state and doors (installed packages, rows written at run time), or something every stack carries, or when its own check runs over the rows a deployment stores — the protocol-19 permission-set field vote and the move of forms out of views among them. No prose is matched.

The question now also reads the stack's own `manifest`, as it reads a package body: a seed dataset declared under `manifest.data` keeps the seed notices listed.

`os migrate meta` prints the count of notices proven absent even when it is zero, whenever the run crossed an entry that asks, and says why a question stayed open. A stack that lists a plugin (`plugins:`, `devPlugins:`) or a `tiers` preset proves nothing absent, because a plugin can register metadata at boot that the stack does not show. The 18.x blank template lists three connector plugins, so an app scaffolded from it keeps every notice listed, and the report now says so:

```
  0 more manual change(s) not listed: no surface they ask about was proven absent from this stack.
    N of the manual change(s) listed above ask whether this stack declares their surface, and this run could not prove it absent: it cannot read `plugins`.
```

The proof covers the definitions the stack declares. Two sources of metadata are outside it, and the line that scopes the count names both: what a deployment stores (Studio, the metadata API), and what the app's `onEnable` hook registers through the engine it is handed at start. `onEnable` is not treated as a carrier: it is described for action handlers and drivers, and registering metadata there is off-label.

An app that lists no plugins, such as one scaffolded from the current blank template, sees the protocol-19 notices about agents, knowledge sources and the other surfaces it does not author, among those that carry a question, leave the default list.

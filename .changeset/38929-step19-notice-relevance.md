---
'@objectstack/spec': patch
'@objectstack/cli': patch
---

fix(spec,cli): `os migrate meta --from 18` proves the protocol-19 notices a stack has no surface for absent, and says why when it cannot

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `MigrationChainResult` (`@objectstack/spec/migrations`) gains the optional member `unanswered` — `{ todos, unread }`, the entries whose relevance question the chain could not answer and what it could not read (`plugins`, `devPlugins`, `tiers`, a key whose value is not a list or a map, an unreadable package body). It moves nothing off any list; it only says why. `--json` is unchanged.

Every protocol-19 semantic entry whose surface is metadata authored under top-level stack keys now carries a `relevantWhen` question naming each key it can be written under (`hooks`, `flows`, `objects` and `objectExtensions`, `data`, `translations`, and so on). On a stack that declares none of them, the chain proves the entry absent, and `os migrate meta` counts it rather than listing it (`--all` lists it). An entry whose surface is host code, or a deployment's own state and doors (stored rows, installed packages, saves and reads at run time), carries no question and is listed to every stack, as before. No prose is matched.

`os migrate meta` now prints the count of notices proven absent even when it is zero, whenever the run crossed an entry that asks, and says why a question stayed open. A stack that lists a plugin (`plugins:`, `devPlugins:`) or a `tiers` preset proves nothing absent, because a plugin can register metadata at boot that the stack does not show. The 18.x blank template lists three connector plugins, so an app scaffolded from it keeps every notice listed, and the report now says so:

```
  0 more manual change(s) not listed: no surface they ask about was proven absent from this stack.
    N of the manual change(s) listed above ask whether this stack declares their surface, and this run could not prove it absent: it cannot read `plugins`.
```

An app that lists no plugins, such as one scaffolded from the current blank template, sees the protocol-19 notices about agents, knowledge sources and every other surface it does not author leave the default list.

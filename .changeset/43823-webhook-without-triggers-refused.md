---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': patch
---

fix(metadata-protocol)!: an active webhook with no trigger event is refused at save

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a webhook saves; `content/docs/automation/webhooks.mdx` carries the rule and is updated here)

**BREAKING** The metadata doors refuse a `webhook` that is active and has no `triggers`, or an empty list, with `422 INVALID_METADATA` and the `webhook/without-triggers` finding `os validate` already reports. Before, it saved, read as live and never sent anything.

FROM `{ name: 'order_hook', url: 'https://…' }` TO `{ name: 'order_hook', url: 'https://…', object: 'order', triggers: ['create'] }`. To keep it off instead, add `isActive: false`.

Refused:

- a live save of a new one, and a save that switches one on without a trigger;
- the publish of a draft whose webhook is not live, alone or in a package (a package publish then publishes nothing);
- a rollback to a version without triggers after the webhook was repaired;
- a package duplicate (the webhook is named in `failed[]`), a move into a package (nothing moves), and an unmanaged package install (rolled back).

Not refused:

- a draft save. The draft's read lists the finding in `_diagnostics.errors`, so its author sees it before publishing;
- a webhook that was already live without a trigger. It is still read, repaired, switched off and deleted, and saving or publishing over it without a trigger succeeds with the finding as an advisory;
- a webhook that is switched off, a managed package install and a restart.

`os validate`, `os build` and `os lint` judge what they judged before. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` lets such a save through with a log line while a deployment migrates.

<!-- adr-0087: registered webhook-without-triggers-refused-at-save -->

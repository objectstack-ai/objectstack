---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': patch
---

fix(metadata-protocol)!: an active webhook with no trigger event is refused at save

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a webhook saves; `content/docs/automation/webhooks.mdx` carries the rule and is updated here)

**BREAKING** The metadata doors refuse a `webhook` that is active and has no `triggers`, or an empty list, with the `webhook/without-triggers` finding `os validate` already reports. Before, it saved, read as live and never sent anything.

FROM `{ name: 'order_hook', url: 'https://…' }` TO `{ name: 'order_hook', url: 'https://…', object: 'order', triggers: ['create'] }`. To keep it off instead, add `isActive: false`.

Refused:

- with `422 INVALID_METADATA`: a live save of a new one, and a save that switches one on without a trigger;
- with the same `422`: the publish of one draft whose webhook is not live. A package publish names it in `failed[]` and publishes nothing;
- with the same `422`: a rollback to an active version without triggers, where the live one is not itself active without a trigger (it was repaired or switched off since);
- with the same `422`: an unmanaged package install, which is rolled back whole;
- a package duplicate, which answers `200` with `success: false`, names the webhook in `failed[]` and makes the copy without it;
- a move into a package, which answers `outcome: 'refused'` and moves nothing. Its dry run still answers `would_move`: a dry run does not ask the save door.

Not refused:

- a draft save. The read of the draft itself lists the finding in `_diagnostics.errors`, so its author sees it before publishing;
- a webhook that was already live without a trigger. It is still read, repaired, switched off and deleted, and saving or publishing over it without a trigger succeeds with the finding as an advisory;
- a webhook that is switched off, a managed package install and a restart.

`os validate`, `os build` and `os lint` judge what they judged before. `validateFunctionalCompleteness` of `@objectstack/lint` gains an optional second parameter, `{ activeWebhooksOnly }`, which skips a switched-off webhook; without it the function answers as before. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` lets such a save through with a log line while a deployment migrates.

<!-- adr-0087: registered webhook-without-triggers-refused-at-save -->

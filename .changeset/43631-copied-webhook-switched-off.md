---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(metadata-protocol,app-shell): a duplicated package's outbound webhooks arrive switched off, and the answer names them

Clause-②: yes (widening) — `notes[].code` of the duplicate answer gains one value
Metadata-protocol: none

Duplicating a package copied its outbound webhooks as they were, so the copy sent its records to the original's receiver from the first save, and nothing said so.

- A copied webhook is now saved with `isActive: false`, with everything else as authored. It counts as copied. The original webhook is unchanged and keeps sending.
- `notes` in the answer of `POST /api/v1/packages/:id/duplicate` has one entry per webhook that was on, with `code: 'webhook_switched_off'`, `type`, `name` and `label`. It does not repeat the webhook's `url`. A webhook that already said `isActive: false` gets no entry.
- A duplicate no longer leaves out a webhook that names no trigger event, as #43823 made it do. The copy arrives switched off like the others, and saving it switched on is refused until it names a trigger.
- `notes[].code` has two values now. A client that switches on it should pass over a code it does not know.
- In Studio, the Duplicate dialog names these webhooks in the reader's language and says where to switch one on: under Advanced › All types in the copy.
- A package duplicated before this change keeps its webhooks as they are.

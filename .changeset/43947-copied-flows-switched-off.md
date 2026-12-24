---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(metadata-protocol,app-shell): a duplicated package's flows that start by themselves arrive switched off, and the answer names them

Clause-②: yes (widening) — `notes[].code` of the duplicate answer gains one value
Metadata-protocol: none

Before, the flows of a duplicated package ran at once: from the first record of the copy, at the next due time, and beside the original's flow on a record of an object outside the package. Now every copied flow that starts by itself, on a record or on a schedule, arrives switched off, whatever its steps do, and the Duplicate dialog names each one. If you relied on a copy that runs, switch those flows on in the copy.

- Such a flow is saved with `status: 'obsolete'`, the state Studio shows as "Switched off", with everything else as authored. It counts as copied. A flow whose `status` is `draft` runs too, so it also arrives off. The original flow is unchanged and keeps running.
- While it is off, a call of it is refused as well: an action that starts it, or another copied flow that has it as a subflow, fails until it is switched on.
- A flow that starts only when it is called (a screen flow, one that an action or another flow starts, an inbound hook) is copied as it is.
- `notes` in the answer of `POST /api/v1/packages/:id/duplicate` has one entry per flow switched off, with `code: 'flow_switched_off'`, `type`, `name` and `label`, and nothing of the flow's steps. A flow that was off already gets no entry. A client that switches on `notes[].code` should pass over a code it does not know.
- In Studio, the Duplicate dialog lists these flows in the reader's language and says where to switch one on: under Automation › Flow in the copy.
- A package duplicated before this change keeps its flows as they are.

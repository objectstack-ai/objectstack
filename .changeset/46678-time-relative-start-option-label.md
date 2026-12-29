---
'@objectstack/lint': minor
---

fix(lint)!: a time-relative flow whose start condition compares a select field with an option's label is refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered publish-refuses-flows-that-save-and-do-not-run) that entry already lists a start condition that compares a select field with one of its option labels, for any flow, and its fix is the one here: compare the option value -->

**BREAKING** for the author of a time-relative flow. Saving or publishing one (Studio, REST, MCP), and `os validate`, `os lint` and `os build`, now refuse a start condition that compares a select field of the swept object (`timeRelative.object`) with an option's label, with `flow-condition-option-label`. The same condition was already refused on a record-triggered flow and in every other place of a time-relative flow.

- **Before:** `record.stage == 'Closed Lost'`, where the option's stored value is `closed_lost`, saved without a word. A record holds the value and not the label, so the flow then acted on no record (written with `!=`, on every one).
- **Now:** the save is refused, and the message names the value to write.

**What to change:** compare with the option's value, `record.stage == 'closed_lost'`. A condition on the stored value saves as before.

A stored flow of this kind is not rewritten and still loads. It is refused at its next save, so correct the condition then.

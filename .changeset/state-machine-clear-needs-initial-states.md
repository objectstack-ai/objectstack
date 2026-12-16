---
'@objectstack/objectql': minor
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(objectql)!: a state machine without initialStates refuses emptying a set state; publish check requires initialStates for a clearable state

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered state-machine-clear-needs-initial-states -->

**BREAKING** accept-set narrowing of the update write and of the publish check, for a `state_machine` validation rule that declares no `initialStates` (or an empty list).

- **Server (by-id update and bulk update, per row, every caller):** such a rule now refuses a write that empties a set state, written as `null`, `''` or a present `undefined`, with `VALIDATION_FAILED` / 400 and the field code `invalid_transition` (`constraint: { from: STATE, to: '' }`). The refusal holds even where the transitions list `''` as a target, and whatever the stored state. A record whose state is already empty can still be set. A rule that declares `initialStates` is unchanged: a clear it lists lands, and the state set afterwards must be one of `initialStates`. Seed replay and the system historical import (`treatAsHistorical`) stay exempt.
- **Publish check (`os validate`, `os build`, `os lint`, the metadata publish door on an `object` write):** `state-machine-no-initial-states` now also refuses a machine without `initialStates` whose transitions list `''` as a target, whatever its `events`, an update-only machine included. An update-only machine with no `''` target is still not reported.

FROM → TO:

| Before | After |
|:--|:--|
| `{ type: 'state_machine', field: 'status', events: ['update'], transitions: { paused: ['open', ''] } }` | `{ type: 'state_machine', field: 'status', events: ['update'], initialStates: ['open'], transitions: { paused: ['open', ''] } }` |

Fix: declare `initialStates` on a machine whose state may be cleared, listing the states a record may be created in and set to again once emptied; or remove `''` from the transitions when the state is not meant to be cleared. A stored object carrying such a machine still loads; its next publish is refused until it declares `initialStates` or drops the `''` target. The upgrade guide entry is `state-machine-clear-needs-initial-states`.

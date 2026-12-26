---
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

fix(runtime): the metadata draft door's answers no longer repeat the item listing, nor carry indentation (#45992)

- `list_metadata_items` with a `contractPath` answers the part of the contract
  it was asked for alone: `type` and `contract`, without `count` and `items`.
  The first `contract: true` read still lists the items.
- Every answer of the door is JSON without indentation. What it says, and which
  contracts fit under the reply cap, do not change.

On four large recorded builds this is 18% less tool output for the model to
carry, with nothing left out.

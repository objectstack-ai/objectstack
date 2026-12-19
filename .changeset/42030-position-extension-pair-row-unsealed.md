---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a saved `position_extension` row of an app's `.custom` pair can be saved again and deleted

Clause-②: no
Metadata-protocol: none

After the first save of a position adjustment, every later save of the same row and its delete were refused `NOT_OVERRIDABLE` ("provided by a managed package and is sealed"), and the read answered `lock: "full"`. So an administrator who adjusted an installed app's position could not change the adjustment, and could not delete it to get the app's own permission sets back.

The cause: the stored row is registered under the pair's package so the security catalog can read it, and the seal check took that registration for an item the pair ships. A stored row's registration is now never counted as a shipped item. The row reads `lock: "none"`, a second save succeeds, and a delete brings back the app's own sets, as an `object_extension` row of the same pair already did.

Every other refusal stays the same: a package that is not the app's pair, the `everyone` / `guest` anchors, a built-in position, removing a set the app does not declare, an empty row, and a code pair's shipped `positionExtensions` entry, which is still sealed. Nothing an author can write changes.

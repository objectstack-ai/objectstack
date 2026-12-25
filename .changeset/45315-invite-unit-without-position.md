---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/platform-objects': patch
---

fix(app-shell,platform-objects): an invitation can name a business unit without a position

Clause-②: yes (widening)
Metadata-protocol: none

The Members page's invite dialog dropped a business unit chosen without a position: the invitation went out without it, and nothing said so. Setup's Invite User refused the same choice. Both now send the unit alone, and the person joins it when they accept. Setup still asks for a business unit when only positions are chosen, and the Members page offers positions once a unit is chosen.

An issuer who may place people into units but has no position to assign is now offered the unit; before, neither dialog showed the placement inputs. The Members page's unit list has a "No placement" row, which takes back a chosen unit and its positions.

The help text of the two inputs, in every platform language, and the description AI assistants read for Invite User say that a unit needs no position.

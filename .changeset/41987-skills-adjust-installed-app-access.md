---
'@objectstack/skills': patch
---

docs(skills): objectstack-data teaches that an installed app's access is adjusted in place in Setup

Clause-②: no
Metadata-protocol: none

`objectstack-data`'s `rules/security.md` gains a section, § An installed app's access is adjusted in Setup, in place. An agent asked to change what an installed app's position, permission set or object gives now answers with the in-place adjustment:

- **The three adjustments.** An object's default visibility (`sharingModel` on the paired package's `object_extension`), the changed cells of a permission set (`permission_extension`) and the sets a position gives (`position_extension`). Each is a difference stored in the app's `.custom` pair, so the app's upgrades keep reaching everything else.
- **Where each is changed.** Its page under Setup → Access & Sharing (Access Overview, Permission Sets → Adjust, Positions), or the door that page uses: `PUT /api/v1/security/object-default-visibility/OBJECT`, `PUT /api/v1/security/permission-sets/NAME/adjustment`, `PUT /api/v1/security/positions/NAME/adjustment`. A position's request carries its whole difference each time, so what is already stored is read first and resent.
- **What comes first.** `POST /api/v1/security/access-impact` shows who gains or loses and writes nothing, as does `?dryRun=true` on the permission-set door. A widening needs `confirmWidening: true` (a default visibility also a `changeNote`), which an agent sends only once the person has confirmed.
- **What an agent does not do.** It does not save, draft, delete or package one of the three rows, since every metadata door refuses the change and names Setup. It does not clone a permission set or copy a position or an object to get the same effect. Row-level rules are the exception the section names: they are not adjusted, so a set is cloned for those.

Two eval cases are added to `evals/hooks-security-seeds-datasources.json`: giving an app's position one more permission set, and making an installed app's records owner-only.

`rules/security.md` grows from 21,648 to 23,374 bytes. One restated sentence of § Row-Level Security is removed first; the rest is new teaching.

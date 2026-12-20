---
'@objectstack/runtime': minor
---

feat(security): Setup can read every access adjustment as it stands against the installed apps

Clause-②: yes — a new public read door widens the public surface
Metadata-protocol: none

- **New read door `GET /api/v1/security/access-adjustment-findings`.** It lists every cell of every access adjustment an organization made to an installed app (an object's default visibility, a position's added or removed sets, a permission set's edited cells), each classified against the app version installed now with the same classes the upgrade plan and the boot report use. The two classes that need a look first come first and carry `requiresAcknowledgement: true`: an adjustment that grants more than the app's new value, and a tightening that no longer takes effect because the app renamed what it pointed at. The answer also names each app with an adjustment and the version the findings were judged against (`apps`).
- Only callers who may manage metadata can read it. It writes, cleans and re-targets nothing.
- A permission set an app upgrade added to a position the organization adjusted is not listed here yet: those lines follow once the marketplace install door records them.

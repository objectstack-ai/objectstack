---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a refused organization switch leaves you in the organization you were in

Clause-②: no
Metadata-protocol: none

Naming an organization you do not belong to is refused with `403 USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION`. That refusal also cleared the active organization of your session, so your next write was refused for having none. It happened at `POST /organization/set-active` (by id, by slug, or for an id that does not exist) and at the two reads `GET /organization/get-organization` and `GET /organization/get-full-organization`.

The refusal is unchanged, and your session now stays in its organization as long as you are still a member of it. If you have been removed from it, the refusal clears it as before, and `set-active` with `organizationId: null` still clears it on request.

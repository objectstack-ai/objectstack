---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): creates that arrive together record one row, and the others are told so

Clause-②: no
Metadata-protocol: none

Sending the same create several times at once now gives the answers it gives one after another: one is recorded, and every other one is refused with the reason.

- `POST /organization/create` with one slug: the others answer `400 ORGANIZATION_ALREADY_EXISTS`. They answered an empty 500.
- `POST /organization/add-member` and `POST /admin/create-user`: the others answer `400 USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION` and `400 USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`. They answered `409 INTERNAL_ERROR`.
- `POST /organization/invite-member` for one person: one invitation is written and one mail is sent. Each request wrote and mailed its own.
- `POST /api/v1/calendar-feeds` for one view: one link is made. Several live links were made.

The last two hold for requests to one server. Two servers on one database can still each record one.

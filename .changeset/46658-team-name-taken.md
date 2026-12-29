---
'@objectstack/plugin-auth': patch
---

fix(auth): a team name the organization already uses is refused with a code and a sentence, not an empty 500

`POST /api/v1/auth/organization/create-team` with a name the organization
already uses, and `/organization/update-team` with a rename to one, answered 500
with an empty body, so the person saw a failed request and no reason. Both now
answer 400 with better-auth's own code `TEAM_ALREADY_EXISTS` and the message
"This organization already has a team with this name. Use a different name.". A
request that states another shipped language gets the same sentence in it as
`userMessage`. Of two requests sent at the same moment one creates the team and
the other gets this answer.

Clause-②: no
Metadata-protocol: none

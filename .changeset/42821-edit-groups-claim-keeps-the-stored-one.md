---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(platform-objects): Edit Groups Claim on an SSO provider shows the stored claim, and confirming it unchanged keeps it

Clause-②: no
Metadata-protocol: none

In **Setup → SSO Providers**, **Edit Groups Claim** opened with an empty field even when the provider had a groups claim, and pressing **Confirm** without typing removed it. Every later sign-in through that provider then mapped no groups.

- The dialog now shows the **Stored groups claim** above the form.
- **New groups claim** left blank keeps the stored claim. That includes a value typed in and cleared again.
- **Remove the groups claim** is a separate checkbox, off by default. With a new claim filled in as well, the save is refused and nothing changes.

For scripts that call `POST /api/v1/auth/admin/sso/set-groups-claim`:

- A blank `groupsClaim` sent on its own still removes the claim, as before. `removeGroupsClaim: true` is the explicit way to do it.
- A body with **no** `groupsClaim` at all used to remove the claim. It now keeps it and answers the claim that is stored. If a script relied on that, send `removeGroupsClaim: true`.
- `GET /api/v1/auth/admin/sso/groups-claim?providerId=ID` is new: it answers `{ providerId, groupsClaim }`, the same as `POST /api/v1/auth/admin/sso/get-groups-claim`, for platform administrators only.

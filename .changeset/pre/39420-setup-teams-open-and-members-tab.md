---
'@objectstack/platform-objects': patch
---

fix(platform-objects): Setup → Teams — a team opens from the list, Create Team asks only for the name, and a team opens on its members

Clause-②: no
Metadata-protocol: none

Who sees it: an organization administrator on Setup → Users & Organization → Teams.

- **The team name opens the team.** The list's default view (By Organization) led with the Organization column, and only the first column of a list is the link that opens a record, so a team could not be opened from the list. Both team views now lead with the name; the By Organization view still groups by organization.
- **Create Team asks only for the name.** The team is created in the organization you are working in, which is the only one you can create it in from there, so the dialog no longer asks for the organization. An AI assistant calling the action creates the team in the active organization as well.
- **A team opens on Team Members.** On the wide record page the tabs beside the details open on their first tab, which was Invitations. The team's tabs are now Team Members, then Invitations.

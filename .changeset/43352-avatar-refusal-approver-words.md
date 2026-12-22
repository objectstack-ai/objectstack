---
'@object-ui/fields': patch
'@objectstack/plugin-approvals': patch
---

fix(fields,approvals): a refused avatar picture says why, and the administrators' routing note names the approver type in the reader's language

Clause-②: no
Metadata-protocol: none

- The avatar field shows a message under its button when a picked file is over 5 MB or is not a picture. Both were refused with nothing on screen. The messages are the ones the image and file fields show, in every shipped language, and a screen reader announces them.
- The approval timeline's note about a request handed to the organization's administrators names a team, department or organization membership level by its word in the reader's language, not as `team`, `department` or `org_membership_level`. Requests already open read the new words too. The stored English comment is unchanged.
- In English, the note, and the notice that no one can approve a request yet, say "organization membership level" instead of `org_membership_level`.

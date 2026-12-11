---
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(identity): Setup's Invite User offers business unit and positions, narrowed to the issuer's delegable scope

Clause-②: yes (widening)
Metadata-protocol: none

Setup's Invite User, on all four of its entries (Users, Members, Invitations and an organization's record page), now asks for an optional business unit and positions besides email and role. The person who accepts the invitation lands in that unit holding those positions, so records, approvals and sharing that hang on positions reach them on the first day. The console lists only the units the inviter may place people into and the positions they may assign, read from their delegable scope, and leaves both inputs out when the inviter has nothing to delegate. Unit and positions go together or not at all: the dialog marks the missing half instead of sending half a placement. The invite door is unchanged and still refuses a unit or position outside the inviter's scope. The Members page dialog and this one now share one rule for when placement is offered.

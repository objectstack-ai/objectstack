---
'@object-ui/app-shell': patch
---

fix(console): Invite User on a phone asks for the email address again

Clause-②: no
Metadata-protocol: none

On a phone, Setup › Users › Invite User (and the same action on Members and Invitations) now draws the email input, and Confirm sends the invitation. Before, at phone width the dialog showed "This parameter cannot be shown … .email" in place of the email input and Confirm stayed disabled, so an administrator could not invite anyone from a phone. The desktop dialog was not affected.

The list's actions on a phone sit on the page's top row, which the app bar draws outside the list page. A press there ran through the console's page-wide action runner, which knows no object, so a param backed by one of the object's fields (`{ field: 'email' }`) could not find it. The row's actions now run through the list's own runner, as the desktop toolbar's do, so field-backed params resolve, the warnings the action declares (such as "Mail is not configured on this server") show, and the list refreshes after the action. No prop or metadata changed. Nothing to migrate.

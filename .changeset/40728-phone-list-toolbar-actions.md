---
'@object-ui/app-shell': patch
---

fix(console): a phone list offers its toolbar actions

Clause-②: no
Metadata-protocol: none

Below the `sm` width a list page drew neither its page bar nor the view bar's acts, and the phone's top row carried only 「Select」, Import and the favorites entry. So every toolbar action an object declares (`locations: ['list']`) had no way in on a phone: at 390 px an administrator found no Invite User on Users, Members or Invitations.

The phone's top row now carries the list's toolbar. The declared primary toolbar action (the one authored `variant: 'primary'`, e.g. Invite User) keeps one inline button unless the page's New leads as the phone 「+」; every other toolbar action is in the toolbar's one ⋯ menu, and the phone's own entries end that same menu, so the row shows one menu, not two. The actions keep the toolbar's capability, `visible` and `disabled` gates and run the same way as on desktop. A list with no toolbar action, and the environment list, keep the ⋮ More as before.

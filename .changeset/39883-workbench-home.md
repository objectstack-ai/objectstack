---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench home, registered as the component `workbench:home`

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the built-in workbench app (`com.objectstack.workbench`), whose Home menu entry is a `type: 'component'` item naming `workbench:home`.

- **New:** the console registers `workbench:home`, a home page drawn inside the app shell from the retired desktop home's sections: the greeting and the line summing up what is waiting; an ask-AI slot (the 「Ask AI」 button that opens the right-side drawer, for now); 「Today」 with three columns — 「Awaiting approval」, 「My tasks」 (a link to the open tasks assigned to you, for now) and 「Notifications」, read from the same feed the sidebar bell reads; 「Recently accessed」, once you have opened something; and, from 1280 px, a right rail exactly one Today column wide with 「My apps」 (your other apps in the switcher's order, System Settings last) and, as its own card, 「Add app」 for those who may add apps. The Today columns and 「My apps」 share one height, so the first row's boxes line up. Below 1280 px the rail's cards follow the main column on the same three tracks.
- Home's activity card draws its rows edge to edge with a rule between them, like the other Home cards.
- On an environment with no product app, the 「Add app」 doors (a new blank app, a template, the marketplace) are expanded in the main column for an administrator who may add apps; a member reads "Your administrator hasn't installed any apps yet."
- The pending-drafts row and the activity feed stay for builders, below the fold.
- `HomeApprovalsColumn`, `HomeNotificationsColumn`, `HomeGreeting` and `useHomeRecentRows` are now shared by the retired home and the workbench home; the retired home draws exactly what it drew before.

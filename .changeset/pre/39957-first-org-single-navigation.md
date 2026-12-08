---
'@object-ui/app-shell': patch
---

fix(console): creating the first organization navigates to the console root once

Clause-②: no
Metadata-protocol: none

Who sees it: a new user who creates their first organization in the first-run "Create workspace" dialog. The organization picker used to navigate to the console root twice: once from the dialog's success callback and again from the one-organization auto-skip once the refreshed list held the new organization. The second navigation aborted the first, and on hosted cloud the first open's one-shot work (installing the Starter app) was spent on the aborted request, so the new workspace opened empty. Selecting an organization is now single-shot for the page: a second select (the auto-skip, or a click on another card while the first switch is in flight) is ignored, and a failed switch leaves the page selectable again.

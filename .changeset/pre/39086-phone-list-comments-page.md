---
'@object-ui/app-shell': patch
---

feat(console): on a phone, the list page's comments icon opens the view's threads as a page

Clause-②: no
Metadata-protocol: none

On a phone, an object's list page shows a comments icon in its top bar, before ⋮, on a grid or a board of an object whose discussion is on (`enable.feeds` not `false`), against a server that answers the threads read. It opens a page over the list with the same threads the desktop comments column lists for the same view and person: the view's saved filter with the filters set on the list and not saved, newest first, with the column's filter menu and no box for a new comment. A card opens its thread the way the record's phone comment page shows one: the comment and its replies, the reply box docked above the keyboard, and a long press for the same actions. The record's name on a card opens the record's page. The page lives in the URL (`?comments=`, and `?commentsRecord=` beside a thread), so Back returns to the list where it was scrolled and a reload reopens the page or the thread. With feeds off there is no icon.

---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/layout': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-report': patch
'@object-ui/plugin-timesheet': patch
---

fix(ui): in Arabic, more icons, counts and notes keep their gap on the side of the text beside them

Clause-②: no
Metadata-protocol: none

In the Arabic console, in 153 more source files:

- The gap between an icon and its label lies between the two. It lay on the icon's other side.
- A count, a time or a button that belongs at the end of its row stands there, and so does the person's own message in the chat.
- The line and the indent of a nested list in these files are on the side the page is read from.
- A switch that is on keeps its thumb inside the track, now on the left. The thumb left the track to the right. Studio's two on/off switches for flows draw their own thumb and are not changed.

Some screens still have the old gaps; a later change turns those. A left-to-right console looks as before.

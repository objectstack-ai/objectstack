---
'@object-ui/app-shell': patch
---

fix(app-shell): every assistant name on Connect an AI Assistant reads on one line

Clause-②: no
Metadata-protocol: none

The assistant picker went to six tiles from 34rem of its own width, sized for WorkBuddy. Doubao Work is the longest name in every non-Chinese locale (76px at the tile's text size, against WorkBuddy's 66px), and between 34rem and 38rem each tile left it less than 76px, so it broke onto two lines while the other five names sat on one: a 1280px window with the sidebar docked showed exactly that. The picker now shows six tiles from 38rem of its own width and three from 19rem, two below, so every name fits on one line. Windows that now show the six tiles as three by two instead of one row: 898 to 961px and 1266 to 1329px with the sidebar docked, 1010 to 1073px with it collapsed. Phones 390px wide and wider keep three by two; narrower ones, such as 375px, now show two by three.

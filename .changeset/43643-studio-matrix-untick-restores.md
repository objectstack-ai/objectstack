---
'@object-ui/app-shell': patch
---

fix(studio): unticking Modify All or View All in the permission matrix takes back what the tick changed

Clause-②: no
Metadata-protocol: none

In Studio's permission matrix, ticking Modify All on an object also turns on Edit and Read and clears both record scopes; ticking View All turns on Read and clears the read scope. Unticking the box now returns the row to what it was, and the page shows no unsaved change. A box ticked in between stays on, together with the Read it needs.

Before, the added grants stayed on and the cleared scopes were lost after the untick, so correcting a slip and then saving granted more than the set had. A bulk button (All, CRUD, R, None) still sets the row anew, and a View All or Modify All read from the server still unticks that box alone. No metadata changed. Nothing to migrate.

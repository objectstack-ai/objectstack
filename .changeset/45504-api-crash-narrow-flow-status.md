---
'@object-ui/app-shell': patch
---

fix(app-shell): a crashed api or flow action says what to do, and a narrow flow header keeps the run status

Clause-②: no
Metadata-protocol: none

- When the target of a `type: 'api'` action, or the start or resume of a flow, crashed on the server, the console showed the server's fixed phrase `Internal server error`, in English in every language. It now shows the sentence a crashed script action shows: the action did not finish, try again, and contact the administrator if it keeps happening. The technical text goes to the browser's console. A sentence the server did write is shown as before.
- In App Studio, the title row of a flow hid the run status when it was narrower than 640 px, for example in a 1280 px window with Properties open. A flow that is switched on but does not run here now says so at every width. Where the buttons take a line of their own, the status starts that line, so the flow's name keeps its room.

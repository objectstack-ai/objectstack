---
'@objectstack/cli': patch
'create-objectstack': patch
---

feat(cli): `os generate` and `os init` write their metadata under PascalCase names, exported by name, the way the starter's own files are

Clause-②: no
Metadata-protocol: none

In a new project, the files `os generate` writes now look like the ones the project started with. `os generate object ticket` declares `export const Ticket` and adds `export { Ticket } from './ticket.object.js';` to `src/objects/index.ts`, next to the starter's `export { Company } …`. Every generator follows the same rule, the PascalCase of the name plus the kind: `TicketViews`, `ResolveTicketAction`, `TicketChangedFlow`, `TicketBoardDashboard`, `HelpdeskApp`, `TriageSkill`, `PriorityPicklist`, `TicketAgentPermissionSet`, `TicketStatsDataset`, `TicketIntakeForm`. A generated file has no default export any more, so `import { Ticket } from './objects'` is the one way to use it, as with the starter's files. `os init` and the Blank template write their starter object, list view and app the same way (`MyAppItem`, `MyAppItemViews`, `MainApp`).

Files you generated before are not touched and keep working. Only a file generated from now on has the new shape: if your own code imported a generated file's default export, import its named export instead (`import Ticket from './ticket.object'` becomes `import { Ticket } from './ticket.object.js'`).

`os generate view class` and other names that are reserved words were refused, because the index line would have bound a name no one can import. A PascalCase name is never a reserved word, so they now generate (`ClassViews`). `os generate object field` and `os generate object object_schema` are refused instead, because the object's name would clash with the `Field` or `ObjectSchema` it imports; pick another name, such as `field_def`.

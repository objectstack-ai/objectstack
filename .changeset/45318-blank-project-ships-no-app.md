---
'create-objectstack': patch
---

feat(create-objectstack): a Blank project ships no app of its own

Clause-②: no
Metadata-protocol: none

A project made with `npm create objectstack` → **Blank** (`-t blank`) now starts empty: no app and no objects. It used to ship one app, "Workspace" (`src/apps/main.app.ts`), whose menu held only the platform's Tasks and Notes. Those are already in the Workbench, the app every environment has, so the Console showed two entries with nearly the same name and the second added nothing.

The Console lists an object once an app lists it, so the closing summary and the project's README name the two commands, in this order: `objectstack generate object NAME`, then `objectstack generate app NAME --object OBJECT`. The project's `app.test.ts` now checks that the running project serves exactly the objects and the app `src/` holds, and shows its name in each of its languages. It stays green as you add your own.

The Starter template is unchanged, and so is every project already created: its files are yours, and its app keeps working. To remove the "Workspace" app from an existing Blank project:

1. Delete `src/apps/main.app.ts` and its export line in `src/apps/index.ts`.
2. Delete the `apps` entry in each file of `src/translations/`.
3. Replace `app.test.ts`: its one case reads that app's menu. Create a new Blank project in another directory (`npm create objectstack@latest scratch -- --template blank --skip-install`) and copy its `app.test.ts` over yours. The file names no project, so it needs no edit.
4. Run `pnpm validate` and `pnpm test`.

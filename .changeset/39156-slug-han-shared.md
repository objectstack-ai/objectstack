---
'@object-ui/react': minor
'@object-ui/app-shell': patch
---

feat(react): `slugify` and the Han romaniser move into `@object-ui/react`, so every create door derives a machine name from a display name with one implementation

Clause-②: yes (ruling 7865388791: new public exports of `@object-ui/react`; the `suggestFrom` describe changes) — contract L2 owed via the seat at the final green head
Metadata-protocol: none

- **New on `@object-ui/react`:** `slugify` (a label as a snake_case identifier), `romanizeHan` (each Chinese word of a text as its toneless pinyin, once the dictionary has loaded), `romanizerPending`, `loadHanRomanizer`, `useHanRomanizer` and `useWhenRomanizerLands`. `pinyin-pro` is now a dependency of `@object-ui/react`; its dictionary still loads as its own lazy chunk on the first Chinese name, never on the first page load.
- **`@object-ui/app-shell`:** `views/metadata-admin/romanizeHan.ts` and `createDerive.ts`'s `slugify` re-export the `@object-ui/react` functions, so Studio's create doors derive exactly as before. `pinyin-pro` moves to app-shell's dev dependencies (one test mocks it).
- No derived name changes, and no metadata changes.

---
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/metadata-protocol': minor
'@object-ui/i18n': minor
---

feat!: an app's skills on the ask surface are capped at 8,000 characters, and os validate, the build and the metadata save door refuse an app over it; Studio's Skills page shows each app's total

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered app-skill-text-over-cap-refused -->

**BREAKING** accept-set narrowing at `os validate`, `os build` and the metadata save door (`@objectstack/cli`, `@objectstack/metadata-protocol`), for an app (package) whose active skills with `surface` `ask` or `both` (or unset) add up to more than 8,000 characters: FROM the app building and its skill saves being stored TO `os validate` / `os build` failing it, and a skill save that raises its total refused `422 INVALID_METADATA`, each naming the total and the cap. The one-line fix: trim the app's ask skill text to 8,000 characters or fewer (shorten `description` / `instructions`, drop unneeded `tools`, set `surface: 'build'` on a skill the ask agent does not need, or set `active: false` on a skill the app does not need). No key is removed and no stored skill is rewritten.

The hosted `ask` agent puts every skill an app (package) binds on the `ask` surface into its system prompt and caps that text per app. The cap and its one measure are now declared in the spec, and the three doors and Studio below count with them:

- `@objectstack/spec/ai` exports `PACKAGE_SKILL_TEXT_CAP` (8,000), `PACKAGE_SKILL_TEXT_SURFACES` (`ask`, `both`), the `PackageSkillTextSource` type (the skill fields the measure reads), `composeSkillSection` (the section the runtime composes for one skill: `### {label} ({name})`, `description`, `instructions`, `Tools: …`), `packageSkillTextLength`, `packageSkillTextTotal`, `countsTowardPackageSkillText` (an active skill with `surface` `ask`, `both` or unset counts; `build` and `active: false` never do), `formatPackageSkillTextCount` and `packageSkillTextCapMessage`.
- `os validate` and `os build` fail an app whose total is over the cap, naming the app, its total and the cap (`8,520 / 8,000`); `--json` carries one `errors[]` row per app (`packageId`, `total`, `cap`, `message`), and `os build` writes no artifact.
- The metadata save door (Studio, `PUT /api/v1/meta/skill/:name`, an MCP draft save) refuses a `skill` save after which the app it lands in is over the cap and higher than before, `422 INVALID_METADATA`, naming the app's total and the cap. A save that lowers an over-cap app is accepted, so an app can be trimmed one skill at a time.
- Studio → AI → Skills shows each app's total against the cap, in red when over.

**What an author changes.** An app that built and saved before and is over the cap now fails `os validate` / `os build`, and a save that adds skill text to it is refused. Shorten the skills' `description` or `instructions`, drop tools a skill does not need, set `surface: 'build'` on a skill the `ask` agent does not need, or set `active: false` on a skill the app does not need, until the total is within 8,000.

---
'@objectstack/spec': minor
'@objectstack/cli': minor
'@objectstack/metadata-protocol': minor
'@object-ui/i18n': minor
---

feat: an app's skills on the ask surface are capped at 8,000 characters, and os validate, the build and the metadata save door refuse an app over it; Studio's Skills page shows each app's total

Clause-②: yes
Metadata-protocol: narrowed

<!-- adr-0087: registered app-skill-text-over-cap-refused -->

The hosted `ask` agent puts every skill an app (package) binds on the `ask` surface into its system prompt and caps that text per app. The cap and its one measure are now declared in the spec, and every door counts with them:

- `@objectstack/spec/ai` exports `PACKAGE_SKILL_TEXT_CAP` (8,000), `composeSkillSection` (the section the runtime composes for one skill: `### {label} ({name})`, `description`, `instructions`, `Tools: …`), `packageSkillTextLength`, `packageSkillTextTotal`, `countsTowardPackageSkillText` (a skill with `surface` `ask`, `both` or unset counts; `build` never does), `formatPackageSkillTextCount` and `packageSkillTextCapMessage`.
- `os validate` and `os build` fail an app whose total is over the cap, naming the app, its total and the cap (`8,520 / 8,000`); `--json` carries one `errors[]` row per app (`packageId`, `code: 'INVALID_METADATA'`, `total`, `cap`, `message`), and `os build` writes no artifact.
- The metadata save door (Studio, `PUT /api/v1/meta/skill/:name`, an MCP draft save) refuses a `skill` save after which the app it lands in is over the cap and higher than before, `422 INVALID_METADATA`, naming the app's total and the cap. A save that lowers an over-cap app is accepted, so an app can be trimmed one skill at a time.
- Studio → AI → Skills shows each app's total against the cap, in red when over.

**What an author changes.** An app that built and saved before and is over the cap now fails `os validate` / `os build`, and a save that adds skill text to it is refused. Shorten the skills' `description` or `instructions`, drop tools a skill does not need, or set `surface: 'build'` on a skill the `ask` agent does not need, until the total is within 8,000.

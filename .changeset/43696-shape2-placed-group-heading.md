---
'@objectstack/lint': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` ask for the child-table heading the page actually draws when two groups place one table — the form and a master-detail block head it with the group placed first, a field tab with the group its own list leads with

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now names the first-placed group's existing `_sections` heading key, and a translator fills it by adding a bundle entry, which no metadata migration writes -->

Two field groups can place the same child table (`fieldGroups[].relatedList`): the parent's own group and a group another extension places with an `after` / `before` anchor. Where they collide, the create and edit form — and a master-detail block on a page, which is the same `MasterDetailForm` — heads the table with whichever of the two it places FIRST (`collectionHeading.ts` in `@object-ui/plugin-form`), reading that group's `objects.<parent>._sections.<group>.label`. The record page is different: it heads the table with the LIST's title, and draws the group's label only inside a field tab the group leads — and that tab is titled by the group its OWN `groups` list leads with (`fieldTabTitleGroup` in `@object-ui/plugin-detail`), which need not be the first-placed group.

The i18n walk behind `os i18n extract` and `os i18n check` computed no positions: it read the groups in served order (the parent's own first, the placed group after), so it always asked for the first SERVED group's heading. When an extension's anchor put its own group first, the walk asked for the OTHER group's key — so a missing translation of the key the page actually reads went unreported, and the wrong key was demanded. The walk now derives the page's placement order from the pure splice `@objectstack/metadata-core` shares (`inPlacementOrder` / `placeInRounds` / `placementAnchorOf`, moved there by #44306 so lint reuses the rule instead of importing a runtime), applies it to the form and the master-detail block alike, and asks a field tab for the key of the group the tab itself leads with.

**BREAKING** for a project with this heading untranslated that runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`: where an extension's anchor places its group ahead of the owner's, the check now names the group the page actually heads the table with instead of the other, so a run that passed before (because the key it demanded was translated) can newly fail (because the key it now demands is not). The remedy is to run `os i18n extract`, then translate the new `_sections` entry. `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged. This completes the child-table heading work shape 1 began in PR #44161.

The maintainer ruled on #43379 (comment 7968801353, Yibo Wang, 2026-12-22) that a missing translation of this heading must be REPORTED by the strict checks, choosing to report it at both the places a group's label is drawn:

> Ruled: A — both cases · #43379 · maintainer Yibo Wang
>
> Option chosen, verbatim: 「两处都补（推荐）」 — 「子表标题和定制包给的页签名漏译时会报出；默认只是警告，开了严格检查的项目可能不通过，需补翻译。」

That ruling names the child-table heading and a customization package's tab name; it does not name the form-vs-two-groups shapes this PR narrows between. The narrowing here — which of two colliding groups the strict check demands — is a stricter, more accurate report of the same heading; please have the maintainer approve this narrowing on this pull request.

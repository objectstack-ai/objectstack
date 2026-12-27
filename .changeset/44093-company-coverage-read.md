---
"@objectstack/spec": minor
"@objectstack/core": patch
"@objectstack/plugin-security": patch
"@objectstack/rest": patch
"@objectstack/client": patch
---

**One read tells which companies the posts of an organization cover.** `POST /api/v1/security/company-coverage` takes business units (`unitIds`) and people (`userIds`), at most 200 of each, and answers per unit and per person which companies are covered. By unit it is what a post held there covers. By person it is what a position without a business unit, or a permission set given directly, covers in the units the person belongs to.

**What a caller is not told is `null`, never "covers none".** A unit is told to a caller who may read it, and a person to whoever may explain that person's access, and to themselves. A company the caller may not read is listed without its name. The answer allows and refuses nothing.

**New:** `security.describeCompanyCoverage(...)` in `@objectstack/client`; the optional member `ISecurityService.describeCompanyCoverage` with `CompanyCoverageAnswer`, `PostCompanyCoverage`, `CompanyCoverageRequestSchema` and `COMPANY_COVERAGE_MAX_IDS` (also from `@objectstack/spec/browser-safe`) in `@objectstack/spec`; `resolveCompanyCoverages` in `@objectstack/core`, which answers many posts in as many reads as one. A deployment whose security service does not have the member answers `501`.

Clause-②: yes (widening)
Metadata-protocol: added

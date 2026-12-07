---
'@objectstack/platform-objects': patch
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/mcp': patch
---

feat(identity): business units carry a location, and `get_current_user` tells the AI where the asker's unit is

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator editing a business unit in Setup, and any AI client that calls MCP `get_current_user` (#40165).

- `sys_business_unit.location` (Setup label **Location**, zh-CN 「所在地」): optional free text for the province and city where the unit is, such as 浙江省绍兴市, in the Identity group. No format validation and no default: empty takes the parent unit's. Capped at 80 characters, the cut the per-conversation asker block applies to every value it prints, so the stored value is never longer than what the model is told. The help says the value is read once per conversation, so a change applies from the next one.
- `get_current_user` answers a new `location` member, `{ value, source, businessUnit? }`, resolved on the same parent walk it already reads (`resolveCallerIdentity`, `@objectstack/core`): the asker's own primary unit (`own_unit`), then the nearest unit above it with a value (`parent_unit`, named), then Company Settings' state and city (`company_settings`), then nothing. Per the maintainer's ruling, a unit of kind `company` with no location stops the walk and nothing is answered: one group-level address could name the wrong province for a subsidiary. A location field-level security hides from the caller, or a chain that ends before the top, answers nothing too. A unit row served without a `location` key (a driver may omit null keys; every unit saved before the column existed) reads as no value, so the walk goes on.
- The Company Settings stand-in reads only `state` and `city`, through the settings service's trusted in-process read (one grouped `getMany` where offered) scoped to the caller's organization, so it applies for an ordinary member without `setup.access`.
- `@objectstack/mcp` exports `McpCallerLocation`; `@objectstack/core` exports `CallerLocation`, `CallerCompanyAddressReader` and `CALLER_LOCATION_MAX_LENGTH`, and `resolveCallerIdentity` takes an optional third `options` argument. Existing callers are unchanged.

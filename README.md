# Evidence branch — positions-centered access administration

Never merged. Mockups and screenshots referenced by SHA from the epic and its child issues.

- `mockups/positions-v6.html` — Setup: access overview, positions, permission sets. Dark bar "阶段" switches phase 1 (UI only) / phase 2 (override layer).
- `mockups/positions-v8.html` — Setup, phase 2 as ruled 2026-12-17: in-place per-cell adjustment of app permission sets (customer wins, diff stored, untouched cells follow upgrades), position add/remove and single-permission supplement set, default visibility widen or tighten, upgrade notice with adopt. Open with `#phase=2&go=set:crm_sales_user:obj`.
- `phase2-customization-design.md` — the phase-2 design: model, three extension shapes, 47 business scenarios with metadata, card list, reader inventory, risks, the seven rulings (all taken as recommended on 2026-12-17).
- `mockups/studio-access-v1.html` — Studio: one package's access overview, permission sets, positions.
- Deep links: `#phase=1&go=pos:sales_rep:members`, `&modal={"k":"addMem","pid":"sales_rep"}`, `&who=ro`, `&set=<id>&stab=adm`, `&pos=<id>&ptab=what`, `&pkg=hot`.
- `screenshots/` — 1440px headless captures of each screen (orange pins = change numbers, yellow stickies = design notes; neither is built).

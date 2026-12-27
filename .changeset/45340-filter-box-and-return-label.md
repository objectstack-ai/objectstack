---
"@object-ui/app-shell": patch
---

fix(ui): filter conditions in Studio's panels read in full, and a branch that leads back keeps its label in view

Clause-②: no
Metadata-protocol: none

- The filter of a dataset, a measure, a lookup field, a report, a list tab or a
  page block opens in a wider box, so "Greater than" and "Greater than or equal"
  both read in full. They both used to read "Greater…".
- On the flow canvas, Fit to view and the opening view make room for the label of
  a branch that leads back, such as "Resubmit". It used to be cut at the edge.

---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
---

fix(metadata-protocol)!: a package that charts its own dataset in a list view installs unmanaged, installs as a customization package, and can be duplicated

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill describes the order in which an install writes the items of a package

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling or stored shape changes: what narrows is which customization files the install door takes, and nothing that is installed already is read or rewritten -->

A list view, or an object's own `listViews`, may draw a chart from a dataset of
the same package. Three doors write a package's items one at a time, objects and
views before datasets, and refused that chart with `422 INVALID_METADATA`
(`chart-dataset-unknown`) because the dataset was not stored yet:

- **The unmanaged install** (`POST /marketplace/install-local` with
  `installMode: 'unmanaged'`) was rolled back.
- **The install of an app's customization package** (`<app>.custom`) was refused
  by the check that runs before the first write.
- **`POST /packages/:id/duplicate`** answered `200` with the object in `failed[]`,
  and the dataset and everything else on that object after it.

Each of them now judges a chart with the datasets it is about to write, their
dimensions and measures included, as the publish of a package does.

A chart on a dataset that neither the package nor the environment holds is
refused as before. So is one on a dimension or measure its dataset does not
declare, and the refusal now names that dimension or measure, where it named the
dataset before.

**BREAKING** A chart of a list view is judged by the dataset the file or the copy
brings, also where a dataset of that name is stored already. What the new dataset
no longer gives is refused: a dimension, a measure, or the object it stands on.

- **A customization package that replaces a dataset** is refused with
  `422 INVALID_METADATA` when a list view in the same file, or an object's own,
  still charts a dimension or measure the file takes away, or belongs to the
  object the file moves the dataset away from. Before, it installed and the chart
  was broken. A dashboard that reads a dimension or measure the file takes away
  was refused already.
- **A duplicate made again over its earlier copy** names an object in `failed[]`
  when it charts a dimension or measure the source's dataset has lost since, or
  when that dataset now stands on another object. Before, the object was copied
  with the broken chart.

Point the chart at what the dataset gives, or keep it in the dataset, and install
or duplicate again.

A duplicate that cannot copy a dataset takes back the copy of an object that
charts it, and names both in `failed[]`.

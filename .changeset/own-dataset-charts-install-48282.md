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

**Refused now:** a customization package that replaces a dataset is judged by the
dataset in the file. A list view, or an object's own, that still charts a
dimension or measure the same file takes away is refused with
`422 INVALID_METADATA`. Before, the file installed and the chart was broken. A
dashboard in such a file was refused already. Take the chart off that dimension
or measure, or keep it in the dataset, and install again.

A duplicate that cannot copy a dataset takes back the copy of an object that
charts it, and names both in `failed[]`.

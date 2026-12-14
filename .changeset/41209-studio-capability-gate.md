---
'@object-ui/app-shell': patch
---

fix(studio): a Studio reader without "Manage Metadata" is no longer offered writes the server refuses

Clause-②: no
Metadata-protocol: none

Inside App Studio, the actions that need the "Manage Metadata" permission (`manage_metadata`) now ask the permission set Studio's entry check already loaded. Before, Studio had no answer to read there and offered every such action to anyone who could open Studio, so a person holding only App Studio access (`studio.access`) saw them and was refused on use.

For that person Studio now withholds, among others: the package ⋯ menu (Edit package info, Duplicate) and Export on a package's 概览 Overview, New similar on a flow and on a permission set (drawn disabled, with the reason), and rollback in an item's History. They still read everything they could read before, History and Audit included. A person who holds "Manage Metadata" sees no change.

Outside Studio nothing changes. No request, verdict or stored value changes: the server refuses the same writes as before.

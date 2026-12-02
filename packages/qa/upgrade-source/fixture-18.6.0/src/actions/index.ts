// The actions in this directory. `objectstack generate action NAME` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a action exported here is part of it,
// and a action file this index does not export is never loaded.
export {};
export { default as markActive } from './mark_active.action';
export { default as closeContact } from './close_contact.action';
export { default as flagContact } from './flag_contact.action';

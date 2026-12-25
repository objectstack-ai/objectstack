/**
 * The result dialog's file writer: the report page's own, loaded on the first
 * Export and not with the dialog (objectstack#45170).
 * A test that presses Export imports `@object-ui/plugin-report` at its top; no gate asks for it.
 */
export { downloadDrawnTables } from '@object-ui/plugin-report';

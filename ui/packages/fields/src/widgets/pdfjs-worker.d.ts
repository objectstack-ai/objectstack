/**
 * The bundler's answer for the one `?url` import in `./pdfjs.ts`. Declared by
 * itself: `vite/client` also declares globals this package's tests declare.
 */
declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url' {
  const url: string;
  export default url;
}

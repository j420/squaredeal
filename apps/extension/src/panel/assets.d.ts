// Vite bundles CSS imports into the page stylesheet (no runtime injection); no exports for TypeScript.
declare module '*.css';
// Vite `?raw`: the file's text, bundled as a string (used for the bundled policy pack JSON).
declare module '*.json?raw' { const text: string; export default text; }

// Vite handles CSS imports; this tells TypeScript they have no exports.
declare module '*.css';
// Vite `?raw`: the file's text, bundled as a string (the synthetic demo policy pack JSON).
declare module '*.json?raw' { const text: string; export default text; }

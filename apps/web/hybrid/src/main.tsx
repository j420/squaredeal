/**
 * D1 hybrid route entry. Zod jitless is set first (no imports; the page CSP has no 'unsafe-eval'),
 * then the app is loaded with a dynamic same-origin import so no schema is built before the setting.
 */
import './jitless.js';

void import('./app-root.js');

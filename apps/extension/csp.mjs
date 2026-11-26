/**
 * Single source of truth for the private extension CSP (REVIEW §2.2, ADR-003/010).
 * Verified in Chrome 158: connect-src alone does not stop <img> egress, hence default-src 'none'.
 * Applies to extension pages AND the MV3 service worker; NOT to content scripts.
 */
export const EXTENSION_PAGES_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "worker-src 'self'",
  "manifest-src 'none'",
  "media-src 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ');

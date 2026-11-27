// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

const NETWORK_BANS = [
  { name: 'fetch', message: 'Private code must not perform network I/O (ADR-002/003).' },
  { name: 'XMLHttpRequest', message: 'Private code must not perform network I/O.' },
  { name: 'WebSocket', message: 'Private code must not perform network I/O.' },
  { name: 'EventSource', message: 'Private code must not perform network I/O.' },
  { name: 'Image', message: 'Image loads are an egress channel.' },
  { name: 'RTCPeerConnection', message: 'WebRTC is an egress channel not governed by CSP.' },
  { name: 'webkitRTCPeerConnection', message: 'WebRTC is an egress channel not governed by CSP.' },
  { name: 'open', message: 'Navigation egress not governed by CSP.' },
  { name: 'location', message: 'Navigation egress not governed by CSP.' },
];
const NETWORK_PROPS = [
  { object: 'navigator', property: 'sendBeacon', message: 'Egress channel.' },
  { object: 'window', property: 'fetch', message: 'Egress channel.' },
  { object: 'globalThis', property: 'fetch', message: 'Egress channel.' },
  { object: 'window', property: 'open', message: 'Navigation egress.' },
  { object: 'self', property: 'fetch', message: 'Egress channel.' },
  { object: 'window', property: 'location', message: 'Navigation egress.' },
  { object: 'document', property: 'location', message: 'Navigation egress.' },
  { object: 'globalThis', property: 'location', message: 'Navigation egress.' },
  { property: 'sendNativeMessage', message: 'Native messaging bypasses CSP.' },
  { property: 'connectNative', message: 'Native messaging bypasses CSP.' },
  { object: 'window', property: 'postMessage', message: 'Cross-context channel forbidden (ADR-005).' },
  { property: 'countTokens', message: 'countTokens can reach the cloud (Firebase #10635). Forbidden in private code.' },
  { property: 'innerHTML', message: 'Unsafe HTML sink (ADR-007).' },
  { property: 'outerHTML', message: 'Unsafe HTML sink (ADR-007).' },
  { property: 'insertAdjacentHTML', message: 'Unsafe HTML sink (ADR-007).' },
];

const EXTENSION_SYNTAX = [
  // Navigation/egress-capable chrome APIs. chrome.tabs.sendMessage/query stay allowed (ADR-0005 messaging).
  { selector: "MemberExpression[object.object.name='chrome'][object.property.name='tabs'][property.name=/^(create|update|duplicate|reload|goBack|goForward|captureVisibleTab)$/]", message: 'chrome.tabs navigation/capture API is egress outside CSP (ADR-0004).' },
  { selector: "MemberExpression[object.object.name='chrome'][object.property.name=/^(windows|downloads|identity|webRequest|declarativeNetRequest|tabCapture|desktopCapture)$/]", message: 'chrome.* API that can cause egress outside CSP (ADR-0004).' },
  { selector: "AssignmentExpression > MemberExpression.left[property.name=/^(href|src|action|formAction|srcdoc)$/]", message: 'URL-bearing DOM property assignment is an egress/navigation channel.' },
  { selector: "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(href|src|action|formaction|srcdoc|ping)$/]", message: 'URL-bearing attribute is an egress/navigation channel.' },
];
/** Page-acting constructs: in src/content/** only content/action.ts (F32's single audited write) may use them. */
const PAGE_ACTING_PROPS = [
  { object: 'Reflect', property: 'apply', message: 'Only content/action.ts may apply extracted methods (F32 single write path).' },
  { object: 'Reflect', property: 'construct', message: 'Only content/action.ts may construct via Reflect (F32).' },
  ...['dispatchEvent', 'click', 'submit', 'requestSubmit', 'focus', 'blur', 'reset', 'showPicker', 'setRangeText', 'execCommand',
    'appendChild', 'insertBefore', 'removeChild', 'replaceChild', 'replaceWith', 'prepend', 'append', 'setAttribute', 'removeAttribute', 'toggleAttribute',
    // F25: selection/scroll page effects; only content/show-on-page.ts, via inline, justified eslint-disable lines.
    'scrollIntoView', 'scrollIntoViewIfNeeded', 'scrollTo', 'scrollBy', 'scroll', 'addRange', 'removeAllRanges', 'removeRange', 'selectAllChildren', 'setBaseAndExtent', 'collapseToStart', 'collapseToEnd', 'deleteFromDocument', 'insertCSS', 'adoptedStyleSheets',
    // Review N2: caret/selection/range writes.
    'select', 'setSelectionRange', 'collapse', 'extend', 'modify', 'setPosition', 'empty', 'surroundContents', 'insertNode', 'deleteContents', 'extractContents']
    .map((property) => ({ property, message: `Page-acting DOM method "${property}" (or its prototype extraction) is banned in content scripts except content/action.ts (F32).` })),
];
const PAGE_ACTING_SYNTAX = [
  { selector: "MemberExpression[property.name='set'][object.type='CallExpression'][object.callee.property.name='getOwnPropertyDescriptor']", message: 'Extracting a DOM property setter is banned in content scripts except content/action.ts (F32).' },
  { selector: "AssignmentExpression > MemberExpression.left[property.name=/^(checked|value|selected|selectedIndex|indeterminate|textContent|innerText|outerText|nodeValue|data|disabled|hidden)$/]", message: 'DOM state writes are banned in content scripts except content/action.ts (F32).' },
  { selector: "AssignmentExpression > MemberExpression.left[property.name=/^(scrollTop|scrollLeft|contentEditable|designMode|hash)$/]", message: 'Scroll, editing-mode and fragment writes are banned in content scripts (review N2).' },
];

const CONTENT_PROPS = [...NETWORK_PROPS,
  { object: 'location', property: 'assign', message: 'Navigation egress.' },
  { object: 'location', property: 'replace', message: 'Navigation egress.' },
  { property: 'src', message: 'Resource loads are egress from the merchant origin.' },
  { property: 'href', message: 'Resource/navigation egress from merchant origin.' }];

export default tseslint.config(
  { ignores: ['.claude/**', '**/dist/**', '**/node_modules/**', 'coverage/**', 'test-results/**', 'playwright-report/**', 'evidence/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Pure packages: no IO, no DOM, no clock, no randomness.
    files: ['packages/domain/src/**/*.ts', 'packages/engine/src/**/*.ts', 'packages/extract/src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...NETWORK_BANS,
        { name: 'document', message: 'Engine/domain are pure (no DOM).' },
        { name: 'localStorage', message: 'Engine/domain are pure (no storage).' },
        { name: 'indexedDB', message: 'Engine/domain are pure (no storage).' },
        { name: 'chrome', message: 'Engine/domain are pure (no extension APIs).' }],
      'no-restricted-properties': ['error', ...NETWORK_PROPS,
        { object: 'Date', property: 'now', message: 'Engine is pure: clock must be passed in.' },
        { object: 'Math', property: 'random', message: 'Engine is deterministic.' }],
      'no-restricted-syntax': ['error',
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'Engine is pure: clock must be passed in.' }],
    },
  },
  {
    // Private extension + local inference: no network.
    files: ['apps/extension/src/**/*.ts', 'apps/extension/src/**/*.tsx', 'packages/ai-local/src/**/*.ts', 'packages/ui/src/**/*.ts', 'packages/ui/src/**/*.tsx', 'packages/records/src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...NETWORK_BANS],
      'no-restricted-properties': ['error', ...NETWORK_PROPS],
      'no-restricted-imports': ['error', { patterns: [
        { group: ['@sd/ai-cloud', '@sd/ai-cloud/*'], message: 'Extension must never import the cloud adapter.' },
        { group: ['firebase/app-check', 'firebase/remote-config', 'firebase/analytics', 'firebase/installations', 'firebase/auth', 'firebase/firestore', 'firebase/functions', 'firebase/performance', 'firebase/messaging', 'firebase/storage', 'firebase/database'], message: 'Private build imports only firebase/app + firebase/ai (ADR-003).' },
        { group: ['@sd/testkit', '@sd/testkit/*'], message: 'Test kit is never shipped.' },
        { group: ['**/web/hybrid/**', '**/web/shared/**', '**/web/studio/**'], message: 'Private code never imports the hosted hybrid route, studio or their Firebase init (ADR-0008).' },
      ] }],
      'no-restricted-syntax': ['error', ...EXTENSION_SYNTAX],
    },
  },
  {
    // The boot hardening module is the one place allowed to touch these APIs (to disable them).
    files: ['apps/extension/src/panel/boot.ts'],
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-globals': 'off' },
  },
  {
    // Hosted no-install preview: fictional page, must make no network requests and never load AI.
    files: ['apps/web/preview/**/*.ts', 'apps/web/preview/**/*.tsx'],
    rules: {
      'no-restricted-globals': ['error', ...NETWORK_BANS],
      'no-restricted-properties': ['error', ...NETWORK_PROPS],
      'no-restricted-imports': ['error', { patterns: [
        { group: ['firebase', 'firebase/*', '@firebase/*', '@sd/ai-cloud', '@sd/ai-local'], message: 'The preview is rules-only and offline (ADR-014).' },
      ] }],
    },
  },
  {
    // D1 hosted hybrid route (ADR-0008) + shared public Firebase init: the only egress is the
    // Firebase SDK itself. No own network calls, no private/extension code, no countTokens.
    files: ['apps/web/hybrid/src/**/*.ts', 'apps/web/hybrid/src/**/*.tsx', 'apps/web/shared/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...NETWORK_BANS],
      'no-restricted-properties': ['error', ...NETWORK_PROPS],
      'no-restricted-imports': ['error', { patterns: [
        { group: ['@sd/ai-local', '@sd/ai-local/*', '**/ai-local/**'], message: 'The hybrid route never imports the private on-device adapter (ADR-0008).' },
        { group: ['**/apps/extension/**', '**/extension/src/**', '**/extension/test-pages/**'], message: 'The hybrid route never imports extension code (ADR-0008).' },
        { group: ['@sd/records', '@sd/records/*', '**/records/src/**'], message: 'No private records on the hosted route.' },
        { group: ['@sd/testkit', '@sd/testkit/*', '**/test/**'], message: 'Test kit / test fixtures are never shipped.' },
        { group: ['**/store/src/**', '**/preview/src/**', '**/studio/src/**'], message: 'The hybrid route is self-contained (shared code lives in apps/web/shared).' },
      ] }],
    },
  },
  {
    // Content scripts additionally cannot navigate or open tabs, and cannot act on the page. The only
    // exception is F32's single write site in content/action.ts, via inline, justified eslint-disable lines.
    files: ['apps/extension/src/content/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', ...CONTENT_PROPS, ...PAGE_ACTING_PROPS],
      'no-restricted-syntax': ['error', ...EXTENSION_SYNTAX, ...PAGE_ACTING_SYNTAX],
    },
  },
  {
    // Tests may assert presence with non-null assertions; production code may not.
    files: ['**/test/**/*.ts', '**/test/**/*.tsx', 'tests/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
);

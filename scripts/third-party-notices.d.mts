/** Types for third-party-notices.mjs (A9 THIRD_PARTY_NOTICES generator). */
export const NOTICES_FILE: string;
export const NOTICES_HEADER: string;
export type NoticePackage = { name: string; version: string; licence: string; root: string; licenceFiles: string[]; files: Set<string> };
export function packagesFor(ids: Iterable<string>): NoticePackage[];
export function renderNotices(ids: Iterable<string>, opts?: { output?: string }): string;
export function noticesCollector(): { plugin: () => { name: string; generateBundle: (...args: unknown[]) => void }; render: (opts?: { output?: string }) => string };
export function noticesPlugin(opts?: { output?: string }): { name: string; enforce: 'post'; generateBundle: (...args: unknown[]) => void };

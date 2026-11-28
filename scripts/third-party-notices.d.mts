/** Types for third-party-notices.mjs (A9 THIRD_PARTY_NOTICES generator). */
export const NOTICES_FILE: string;
export const NOTICES_HEADER: string;
export const NOTICES_INPUTS_FILE: string;
export type NoticePackage = { name: string; version: string; licence: string; root: string; licenceFiles: string[]; files: Set<string> };
export function packagesFor(ids: Iterable<string>): NoticePackage[];
export function renderNotices(ids: Iterable<string>, opts?: { output?: string }): string;
export function noticesArtifacts(ids: Iterable<string>, opts?: { output?: string }): { text: string; inputs: string };
export function checkNotices(dir: string, label?: string): string[];
export function noticesCollector(): { plugin: () => { name: string; generateBundle: (...args: unknown[]) => void }; write: (dir: string, opts?: { output?: string }) => void };
export function noticesPlugin(opts?: { output?: string }): { name: string; enforce: 'post'; generateBundle: (...args: unknown[]) => void };
export const REQUIRED_NOTICE_PACKAGES: readonly string[];
export function packageRootOf(id: string): string | null;

export const REPO: string;
export function nodeBin(pkg: string, args: string[], fromDir?: string): [string, string[]];
export function webViteBuild(extraArgs?: string[]): { cmd: string; args: string[]; cwd: string };
export function isMainModule(metaUrl: string): boolean;

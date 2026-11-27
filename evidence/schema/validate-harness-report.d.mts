/** Types for validate-harness-report.mjs (dependency-free checker of harness-report.schema.json). */
export type JsonSchema = Record<string, unknown>;
export declare const SUPPORTED: ReadonlySet<string>;
export declare const SCHEMA: JsonSchema;
export declare function unsupportedKeywords(schema: JsonSchema, path?: string): string[];
export declare function validate(schema: JsonSchema, value: unknown, path?: string): string[];
export declare function semanticIssues(report: Record<string, unknown>): string[];
export declare function checkReport(value: unknown): string[];
export declare const SEMVER: RegExp;
export declare function normaliseNotes(notes: string): string;

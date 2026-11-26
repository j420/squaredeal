/**
 * Single import point for workspace modules the studio needs that are not (yet) re-exported from
 * their package entry points (lane ownership: @sd/extract and @sd/ai-cloud index files belong to
 * other lanes; see docs/lanes/studio-report.md "contract-change requests").
 */
export * from '../../../../packages/extract/src/pack/index.js';
export * from '../../../../packages/ai-cloud/src/prompts/index.js';

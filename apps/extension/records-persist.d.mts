/** Records-persistence build flag: 'off' (release/control default), 'opt-in' (TEST build), 'on' (SD_RECORDS_PERSIST=1). */
export function recordsPersist(variant: string, env?: Record<string, string | undefined>): 'off' | 'opt-in' | 'on';

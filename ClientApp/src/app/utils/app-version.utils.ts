export interface AppVersionInfo {
    version: string;
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/**
 * Validates the version stamp emitted by scripts/write-version.mjs. Anything missing,
 * malformed, or not a semantic version becomes null so the menu label hides instead of
 * showing garbage.
 */
export function parseAppVersion(value: unknown): AppVersionInfo | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

    const version = (value as Record<string, unknown>)['version'];
    if (typeof version !== 'string') return null;
    const trimmed = version.trim();
    return VERSION_PATTERN.test(trimmed) ? { version: trimmed } : null;
}

/** Formats the menu version label, e.g. "v1.0.0". */
export function describeAppVersion(info: AppVersionInfo | null): string {
    return info ? `v${info.version}` : '';
}

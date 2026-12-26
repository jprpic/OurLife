import type { ActiveContext } from '../services/household-context.service';

/**
 * Stable identity key for an active context: Personal, or a Household by id so a
 * rename is not treated as a context change.
 */
export function activeContextKey(active: ActiveContext): string {
    return active.kind === 'household' ? `household:${active.id}` : 'personal';
}

export type ReorderPosition = 'before' | 'after';

export interface ReorderDrop {
    draggedId: string;
    targetId: string;
    position: ReorderPosition;
}

export function reorderItemRelativeTo<T>(
    items: readonly T[],
    getId: (item: T) => string,
    draggedId: string,
    targetId: string,
    position: ReorderPosition,
): T[] {
    const reordered = [...items];
    const from = reordered.findIndex((item) => getId(item) === draggedId);
    if (from < 0 || draggedId === targetId) return reordered;

    const [draggedItem] = reordered.splice(from, 1);
    const targetIndex = reordered.findIndex((item) => getId(item) === targetId);
    if (targetIndex < 0) return [...items];

    reordered.splice(targetIndex + (position === 'after' ? 1 : 0), 0, draggedItem);
    return reordered;
}

export function reorderItemByOffset<T>(
    items: readonly T[],
    getId: (item: T) => string,
    draggedId: string,
    offset: number,
): T[] {
    const from = items.findIndex((item) => getId(item) === draggedId);
    if (from < 0) return [...items];

    const to = Math.max(0, Math.min(items.length - 1, from + offset));
    if (from === to) return [...items];

    const target = items[to];
    return reorderItemRelativeTo(items, getId, draggedId, getId(target), to < from ? 'before' : 'after');
}

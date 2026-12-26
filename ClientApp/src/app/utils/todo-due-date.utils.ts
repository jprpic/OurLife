export function formatTodoDueDate(dueDate: string): string {
    const [year, month, day] = dueDate.split('-');
    return `${day}-${month}-${year}`;
}

export function localCalendarDate(now: number): string {
    const today = new Date(now);
    return [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0'),
    ].join('-');
}

export function isTodoDueDateOverdue(dueDate: string | null | undefined, now: number = Date.now()): boolean {
    if (!dueDate) return false;
    return dueDate < localCalendarDate(now);
}

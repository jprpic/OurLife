export function formatTodoDueDate(dueDate: string): string {
    const [year, month, day] = dueDate.split('-');
    return `${day}-${month}-${year}`;
}

export function isTodoDueDateOverdue(dueDate: string | null | undefined, now: number = Date.now()): boolean {
    if (!dueDate) return false;
    const today = new Date(now);
    const localToday = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0'),
    ].join('-');
    return dueDate < localToday;
}

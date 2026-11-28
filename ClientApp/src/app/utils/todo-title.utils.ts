export function capitalizeTodoTitle(title: string): string {
    return title.replace(/\p{L}/u, (letter) => letter.toUpperCase());
}
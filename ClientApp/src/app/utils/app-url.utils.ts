export function buildAppUrl(returnTarget: string, baseUrl: string = document.baseURI): string {
    const relativeTarget = returnTarget.replace(/^\/+/, '');
    return new URL(`./${relativeTarget}`, baseUrl).toString();
}

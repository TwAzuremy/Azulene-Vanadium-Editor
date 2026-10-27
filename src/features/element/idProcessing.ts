/** Joins the truthy class names into a single space-separated string. */
export function combinedClassName(...classNames: (string | undefined | null | false)[]): string {
    return classNames.filter(Boolean).join(" ");
}

/** Pictures on other sites load straight from there: our server never fetches an address someone typed in. */
export const elsewhere = (src: string | null | undefined) => /^https?:/i.test(src ?? "");

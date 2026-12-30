/** Text that a customer typed must never run as a formula when the file is opened in Excel. */
export const plainCell = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s.,]+$/.test(v) ? `'${v}` : v);

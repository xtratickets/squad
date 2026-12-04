/** Product flavors/options are stored as one comma-separated string, e.g. "Vanilla,Chocolate". */

export const parseOptions = (raw: string | null | undefined): string[] =>
    (raw ?? '').split(',').map(o => o.trim()).filter(Boolean);

/** Normalises user input (string or array) into the stored form; null when empty. */
export const normalizeOptions = (input: unknown): string | null => {
    const list = Array.isArray(input) ? input.map(String) : typeof input === 'string' ? input.split(/[,\n]/) : [];
    const unique = [...new Set(list.map(o => o.trim()).filter(Boolean))];
    return unique.length ? unique.join(',') : null;
};

export class OptionError extends Error {}

/**
 * Validates the option chosen for an order line against the product's configured options.
 * Returns the option to store (null when the product has none). Throws when a required choice is missing/invalid.
 */
export const resolveOption = (
    product: { name: string; options: string | null },
    chosen: unknown,
): string | null => {
    const allowed = parseOptions(product.options);
    if (allowed.length === 0) return null;
    const value = typeof chosen === 'string' ? chosen.trim() : '';
    if (!value) throw new OptionError(`Please choose an option for ${product.name}`);
    if (!allowed.includes(value)) throw new OptionError(`Invalid option "${value}" for ${product.name}`);
    return value;
};

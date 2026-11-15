/**
 * Returns an error message if `base` (the invoice amount the promo applies to)
 * falls outside the promo's optional min/max invoice caps, otherwise null.
 */
export const checkInvoiceRange = (
    promo: { minInvoice?: number | null; maxInvoice?: number | null },
    base: number,
): string | null => {
    if (promo.minInvoice != null && base < promo.minInvoice) {
        return `Promo code requires a minimum of EGP ${promo.minInvoice} (current: EGP ${Math.round(base)})`;
    }
    if (promo.maxInvoice != null && base > promo.maxInvoice) {
        return `Promo code is only valid up to EGP ${promo.maxInvoice} (current: EGP ${Math.round(base)})`;
    }
    return null;
};

/** Parses an optional numeric field: empty/null -> null, otherwise a finite number (NaN -> undefined = invalid). */
export const parseOptionalAmount = (v: unknown): number | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
};

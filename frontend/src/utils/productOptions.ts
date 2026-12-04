import type { Product } from '../types';

/** Flavors/options are stored as one comma-separated string, e.g. "Vanilla,Chocolate". */
export const parseOptions = (raw?: string | null): string[] =>
    (raw ?? '').split(',').map(o => o.trim()).filter(Boolean);

export const getProductOptions = (p: Pick<Product, 'options'>): string[] => parseOptions(p.options);

/** Cart lines are unique per product + chosen option. */
export const lineKey = (productId: string, option?: string | null): string => `${productId}::${option ?? ''}`;

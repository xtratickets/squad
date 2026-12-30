export interface Movement {
    productId: string;
    qty: number;
    type: string;
    reference: string | null;
    createdAt: Date;
}

export interface StockSummary {
    openingStock: number;
    received: number;
    removed: number;
    adjusted: number;
    /** Net units taken by orders (sales minus returns from cancelled/edited orders). */
    orderOut: number;
    closingStock: number;
}

/** 'deduct' rows are stored positive by orders and negative by manual edits, so normalise the sign. */
export const signedQty = (m: Pick<Movement, 'qty' | 'type'>) => (m.type === 'deduct' ? -Math.abs(m.qty) : m.qty);

/**
 * Reconstructs a product's stock over a period by walking back from its current quantity.
 * `movements` must hold every movement of the product from the period start until now;
 * `end` is exclusive, omitted means "up to now".
 */
export const summarizeStock = (currentStock: number, movements: Movement[], end?: Date): StockSummary => {
    let afterPeriod = 0, received = 0, removed = 0, adjusted = 0, orderOut = 0;

    for (const m of movements) {
        const qty = signedQty(m);
        if (end && m.createdAt >= end) afterPeriod += qty;
        else if (m.reference?.startsWith('order_')) orderOut -= qty;
        else if (m.type === 'reset' || m.type === 'adjustment') adjusted += qty;
        else if (qty > 0) received += qty;
        else removed -= qty;
    }

    const closingStock = currentStock - afterPeriod;
    const openingStock = closingStock - received + removed - adjusted + orderOut;
    return { openingStock, received, removed, adjusted, orderOut, closingStock };
};

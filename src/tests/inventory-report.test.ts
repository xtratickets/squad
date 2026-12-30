import { summarizeStock, Movement } from '../utils/inventory-report';

const move = (qty: number, type: string, reference: string, day: number): Movement => ({
    productId: 'p', qty, type, reference, createdAt: new Date(Date.UTC(2026, 0, day)),
});

describe('summarizeStock', () => {
    const movements = [
        move(20, 'add', 'initial_stock', 2),
        move(5, 'deduct', 'order_a', 3),        // sale: stored positive
        move(2, 'add', 'order_a_cancel', 4),    // returned by cancellation
        move(-3, 'deduct', 'damaged', 5),       // manual deduction: stored negative
        move(-1, 'adjustment', 'manual_edit', 6),
        move(4, 'deduct', 'order_b', 20),       // after the period
    ];

    it('reconciles opening and closing stock for a period', () => {
        const s = summarizeStock(9, movements, new Date(Date.UTC(2026, 0, 10)));
        expect(s).toEqual({ openingStock: 0, received: 20, removed: 3, adjusted: -1, orderOut: 3, closingStock: 13 });
        expect(s.openingStock + s.received - s.removed + s.adjusted - s.orderOut).toBe(s.closingStock);
    });

    it('treats an open-ended period as up to now', () => {
        expect(summarizeStock(9, movements).closingStock).toBe(9);
    });
});

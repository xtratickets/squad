import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { adminService, type InventoryOrderLine, type InventoryProductRow } from '../../services/admin.service';
import GlassPanel from '../../components/common/GlassPanel';
import Button from '../../components/common/Button';
import { Select } from '../../components/common/FormElements';
import DataTable from '../../components/common/DataTable';
import { exportExcelReport, exportPdfReport, type ExportColumn, type ExportSection } from '../../utils/exporter';
import type { Category, Product } from '../../types';

/** Products at or below this closing quantity are flagged. */
const LOW_STOCK = 5;
const PAGE_SIZE = 50;

const money = (n: number) => `EGP ${Math.round(n).toLocaleString('en-US')}`;
const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '—');
/** Local calendar date as YYYY-MM-DD (the format of date inputs). */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Local midnight of a YYYY-MM-DD value, shifted by `addDays`. */
const midnight = (day: string, addDays = 0) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d + addDays);
};

interface Totals {
    openingStock: number; received: number; removed: number; adjusted: number; orderOut: number; closingStock: number;
    soldQty: number; revenue: number; cost: number; profit: number; stockValue: number;
}
interface CategoryRow extends Totals { id: string; name: string; products: number; }
interface DayRow { id: string; orders: number; qty: number; revenue: number; }

const emptyTotals = (): Totals => ({ openingStock: 0, received: 0, removed: 0, adjusted: 0, orderOut: 0, closingStock: 0, soldQty: 0, revenue: 0, cost: 0, profit: 0, stockValue: 0 });
const addProduct = (t: Totals, p: InventoryProductRow) => {
    t.openingStock += p.openingStock; t.received += p.received; t.removed += p.removed; t.adjusted += p.adjusted;
    t.orderOut += p.orderOut; t.closingStock += p.closingStock; t.soldQty += p.soldQty; t.revenue += p.revenue;
    t.cost += p.cost; t.profit += p.profit; t.stockValue += p.closingStock * p.unitCost;
};

type StockFields = Pick<Totals, 'openingStock' | 'received' | 'removed' | 'adjusted' | 'orderOut' | 'closingStock'>;
const stockColumns = <T extends StockFields>(): ExportColumn<T>[] => [
    { header: 'Opening', value: r => r.openingStock },
    { header: 'Received', value: r => r.received },
    { header: 'Removed', value: r => r.removed },
    { header: 'Adjusted', value: r => r.adjusted },
    { header: 'Out via Orders', value: r => r.orderOut },
    { header: 'Closing', value: r => r.closingStock },
];
const salesColumns = <T extends { soldQty: number; revenue: number; cost: number; profit: number }>(totalRevenue: number): ExportColumn<T>[] => [
    { header: 'Qty Sold', value: r => r.soldQty },
    { header: 'Revenue (EGP)', value: r => Math.round(r.revenue) },
    { header: 'Cost (EGP)', value: r => Math.round(r.cost) },
    { header: 'Profit (EGP)', value: r => Math.round(r.profit) },
    { header: 'Margin', value: r => percent(r.profit, r.revenue) },
    { header: 'Share of Sales', value: r => percent(r.revenue, totalRevenue) },
];
const lineColumns: ExportColumn<InventoryOrderLine>[] = [
    { header: 'Date', value: l => new Date(l.date).toLocaleString() },
    { header: 'Order', value: l => l.orderId.slice(0, 8) },
    { header: 'Type', value: l => l.orderType },
    { header: 'Room', value: l => l.room ?? '' },
    { header: 'Staff', value: l => l.staff },
    { header: 'Product', value: l => l.productName },
    { header: 'Category', value: l => l.categoryName },
    { header: 'Option', value: l => l.option ?? '' },
    { header: 'Qty', value: l => l.qty },
    { header: 'Unit Price (EGP)', value: l => l.unitPrice },
    { header: 'Total (EGP)', value: l => l.total },
];
const dayColumns: ExportColumn<DayRow>[] = [
    { header: 'Date', value: d => d.id },
    { header: 'Orders', value: d => d.orders },
    { header: 'Qty Sold', value: d => d.qty },
    { header: 'Revenue (EGP)', value: d => Math.round(d.revenue) },
];

/** DataTable columns mirroring the export columns, so screen and files never drift apart. */
const tableColumns = <T,>(columns: ExportColumn<T>[]) =>
    columns.map(c => ({ header: c.header, key: c.header, render: (row: T) => <span style={{ whiteSpace: 'nowrap' }}>{c.value(row)}</span> }));

const InventoryReport: React.FC = () => {
    const [from, setFrom] = useState(() => isoDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
    const [to, setTo] = useState(() => isoDay(new Date()));
    const [categoryId, setCategoryId] = useState('');
    const [productId, setProductId] = useState('');
    const [categories, setCategories] = useState<Category[]>([]);
    const [productList, setProductList] = useState<Product[]>([]);

    const [report, setReport] = useState<{ products: InventoryProductRow[]; lines: InventoryOrderLine[] }>({ products: [], lines: [] });
    const [loading, setLoading] = useState(false);
    const [view, setView] = useState<'products' | 'categories' | 'days' | 'orders'>('products');
    const [page, setPage] = useState(1);

    const validRange = Boolean(from && to && from <= to);

    useEffect(() => {
        adminService.getCategories().then(r => setCategories(r.data)).catch(() => toast.error('Failed to load categories'));
        adminService.getProducts({ page: 1, pageSize: 10000 }).then(r => setProductList(r.data.data)).catch(() => toast.error('Failed to load products'));
    }, []);

    useEffect(() => {
        if (!validRange) return;
        let cancelled = false;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLoading(true);
        adminService.getInventoryReport({
            startDate: midnight(from).toISOString(),
            endDate: midnight(to, 1).toISOString(), // exclusive: covers the whole "to" day
            categoryId: categoryId || undefined,
            productId: productId || undefined,
        })
            .then(r => { if (!cancelled) { setReport(r.data); setPage(1); } })
            .catch(() => { if (!cancelled) { setReport({ products: [], lines: [] }); toast.error('Failed to load inventory report'); } })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [from, to, categoryId, productId, validRange]);

    const analysis = useMemo(() => {
        const totals = emptyTotals();
        const byCategory = new Map<string, CategoryRow>();
        report.products.forEach(p => {
            addProduct(totals, p);
            let row = byCategory.get(p.categoryName);
            if (!row) byCategory.set(p.categoryName, row = { ...emptyTotals(), id: p.categoryName, name: p.categoryName, products: 0 });
            row.products += 1;
            addProduct(row, p);
        });

        const byDay = new Map<string, DayRow & { orderIds: Set<string> }>();
        report.lines.forEach(l => {
            const day = isoDay(new Date(l.date));
            let row = byDay.get(day);
            if (!row) byDay.set(day, row = { id: day, orders: 0, qty: 0, revenue: 0, orderIds: new Set() });
            row.orderIds.add(l.orderId);
            row.orders = row.orderIds.size;
            row.qty += l.qty;
            row.revenue += l.total;
        });

        return {
            totals,
            categories: [...byCategory.values()].sort((a, b) => b.revenue - a.revenue),
            days: [...byDay.values()].sort((a, b) => b.id.localeCompare(a.id)),
            orders: new Set(report.lines.map(l => l.orderId)).size,
            best: report.products.filter(p => p.soldQty > 0).sort((a, b) => b.soldQty - a.soldQty).slice(0, 5),
            unsold: report.products.filter(p => p.soldQty === 0 && p.closingStock > 0),
            low: report.products.filter(p => p.closingStock <= LOW_STOCK).sort((a, b) => a.closingStock - b.closingStock),
        };
    }, [report]);

    const { totals } = analysis;
    const periodLabel = from === to ? from : `${from} to ${to}`;
    const scopeLabel = productList.find(p => p.id === productId)?.name
        ?? categories.find(c => c.id === categoryId)?.name
        ?? 'All Products';

    const productColumns: ExportColumn<InventoryProductRow>[] = [
        { header: 'Product', value: r => r.name },
        { header: 'Category', value: r => r.categoryName },
        ...stockColumns<InventoryProductRow>(),
        ...salesColumns<InventoryProductRow>(totals.revenue),
        { header: 'Orders', value: r => r.ordersCount },
        { header: 'Stock Value (EGP)', value: r => Math.round(r.closingStock * r.unitCost) },
    ];
    const categoryColumns: ExportColumn<CategoryRow>[] = [
        { header: 'Category', value: r => r.name },
        { header: 'Products', value: r => r.products },
        ...stockColumns<CategoryRow>(),
        ...salesColumns<CategoryRow>(totals.revenue),
        { header: 'Stock Value (EGP)', value: r => Math.round(r.stockValue) },
    ];

    const summary = [
        { label: 'Period', value: periodLabel },
        { label: 'Scope', value: scopeLabel },
        { label: 'Orders', value: analysis.orders },
        { label: 'Units sold', value: totals.soldQty },
        { label: 'Revenue', value: money(totals.revenue) },
        { label: 'Cost of sales', value: money(totals.cost) },
        { label: 'Profit', value: money(totals.profit) },
        { label: 'Margin', value: percent(totals.profit, totals.revenue) },
        { label: 'Opening stock', value: totals.openingStock },
        { label: 'Closing stock', value: totals.closingStock },
        { label: 'Stock value (cost)', value: money(totals.stockValue) },
        { label: 'Low stock items', value: analysis.low.length },
        { label: 'Unsold items', value: analysis.unsold.length },
    ];

    const exportReport = (kind: 'excel' | 'pdf') => {
        const sections: ExportSection[] = [
            { title: 'By Category', columns: categoryColumns, rows: analysis.categories },
            { title: 'By Product', columns: productColumns, rows: report.products },
            { title: 'By Day', columns: dayColumns, rows: analysis.days },
            { title: 'Orders', columns: lineColumns, rows: report.lines },
        ];
        const opts = {
            title: `Inventory Report – ${scopeLabel} – ${periodLabel}`,
            filename: `Inventory_Report_${scopeLabel}_${periodLabel}`.replace(/\s+/g, '_'),
            sections,
            summary,
        };
        try {
            if (kind === 'excel') exportExcelReport(opts);
            else exportPdfReport(opts);
        } catch (err) {
            console.error('Export failed', err);
            toast.error('Export failed');
        }
    };

    const pageCount = Math.max(1, Math.ceil(report.lines.length / PAGE_SIZE));
    const canExport = !loading && validRange && report.products.length > 0;
    const dateStyle: React.CSSProperties = { padding: '8px 10px', background: 'rgba(0,0,0,0.2)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '6px' };
    const labelStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase' };

    const highlights = [
        { title: 'Best sellers', items: analysis.best.map(p => ({ id: p.id, name: p.name, value: `${p.soldQty} sold` })) },
        { title: `Low stock (${LOW_STOCK} or less)`, items: analysis.low.map(p => ({ id: p.id, name: p.name, value: `${p.closingStock} left` })) },
        { title: 'In stock, no sales', items: analysis.unsold.map(p => ({ id: p.id, name: p.name, value: `${p.closingStock} in stock` })) },
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <GlassPanel style={{ padding: '20px', display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <label style={labelStyle}>From<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} style={dateStyle} /></label>
                    <label style={labelStyle}>To<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} style={dateStyle} /></label>
                    <Select
                        label="Category"
                        value={categoryId}
                        onChange={e => { setCategoryId(e.target.value); setProductId(''); }}
                        style={{ minWidth: '180px' }}
                        options={[{ value: '', label: 'All Categories' }, ...categories.map(c => ({ value: c.id, label: c.name }))]}
                    />
                    <Select
                        label="Product"
                        value={productId}
                        onChange={e => setProductId(e.target.value)}
                        style={{ minWidth: '200px' }}
                        options={[{ value: '', label: 'All Products' }, ...productList.filter(p => !categoryId || p.categoryId === categoryId).map(p => ({ value: p.id, label: p.name }))]}
                    />
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                    <Button variant="secondary" size="small" disabled={!canExport} onClick={() => exportReport('excel')} icon={<FileSpreadsheet size={16} />}>Excel</Button>
                    <Button variant="secondary" size="small" disabled={!canExport} onClick={() => exportReport('pdf')} icon={<FileText size={16} />}>PDF</Button>
                </div>
            </GlassPanel>

            <div>
                <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0 }}>{scopeLabel}</h2>
                <div style={{ fontSize: '13px', color: validRange ? 'var(--text-muted)' : 'var(--danger)' }}>
                    {!validRange ? 'Choose a start date that is not after the end date.' : loading ? 'Loading…' : periodLabel}
                </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', opacity: loading ? 0.5 : 1 }}>
                {summary.slice(2).map(s => (
                    <GlassPanel key={s.label} style={{ padding: '16px' }}>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{s.label}</div>
                        <div style={{ fontSize: '20px', fontWeight: 700 }}>{s.value}</div>
                    </GlassPanel>
                ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                {highlights.map(h => (
                    <GlassPanel key={h.title} style={{ padding: '16px' }}>
                        <div style={{ fontWeight: 700, marginBottom: '8px' }}>{h.title}</div>
                        <div style={{ maxHeight: '160px', overflowY: 'auto', fontSize: '13px' }}>
                            {h.items.length === 0 && <div style={{ color: 'var(--text-muted)' }}>None</div>}
                            {h.items.map(i => (
                                <div key={i.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '4px 0' }}>
                                    <span dir="auto">{i.name}</span>
                                    <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{i.value}</span>
                                </div>
                            ))}
                        </div>
                    </GlassPanel>
                ))}
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {([['products', 'By Product'], ['categories', 'By Category'], ['days', 'By Day'], ['orders', 'Orders']] as const).map(([key, label]) => (
                    <Button key={key} size="small" variant={view === key ? 'primary' : 'secondary'} onClick={() => setView(key)}>{label}</Button>
                ))}
            </div>

            {view === 'products' && <DataTable data={report.products} columns={tableColumns(productColumns)} searchKey="name" searchPlaceholder="Search product name..." loading={loading} />}
            {view === 'categories' && <DataTable data={analysis.categories} columns={tableColumns(categoryColumns)} loading={loading} />}
            {view === 'days' && <DataTable data={analysis.days} columns={tableColumns(dayColumns)} loading={loading} />}
            {view === 'orders' && (
                <>
                    <DataTable data={report.lines.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} columns={tableColumns(lineColumns)} loading={loading} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-muted)', fontSize: '14px' }}>{report.lines.length} order lines · page {page} of {pageCount}</span>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <Button variant="secondary" onClick={() => setPage(p => p - 1)} disabled={page <= 1}>Prev</Button>
                            <Button variant="secondary" onClick={() => setPage(p => p + 1)} disabled={page >= pageCount}>Next</Button>
                        </div>
                    </div>
                </>
            )}

            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Sales count approved orders, before order-level discounts, fees and tax. Cost and stock value use each product's current cost.
            </div>
        </div>
    );
};

export default InventoryReport;

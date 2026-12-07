import { and, eq, gte, lte, lt, sql, isNull, desc } from 'drizzle-orm';
import { db } from '../db';
import { products } from '../db/schema/product';
import { stockMovements } from '../db/schema/stock';
import { productionEntries } from '../db/schema/production';
import { orders } from '../db/schema/order';
import { sales, saleItems } from '../db/schema/sales';

export type Pagination = { page: number; limit: number; total: number; totalPages: number };
export type DateRange = { start: Date; end: Date } | null;

export type SalesReportRow = {
	id: string;
	date: Date;
	buyerName: string;
	saleNumber: string | null;
	netWeight: number | null;
	type: 'sale' | 'order';
	total: number;
	status: string;
	isDraft: boolean;
	excluded: boolean;
};

export type SalesReport = {
	summary: {
		totalTransactions: number;
		totalValue: number;
		paidCount: number;
		awaitingCount: number;
		draftCount: number;
		draftValue: number;
	};
	rows: SalesReportRow[];
	totalRow: { count: number; value: number };
	pagination: Pagination;
	dataRange: DateRange;
};

export type StockMovementLogRow = {
	id: string;
	productId: string;
	productName: string;
	productCode: string;
	movementDate: Date;
	movementType: string;
	quantityChange: number;
	note: string | null;
	reason: string | null;
};

export type StockReport = {
	rows: Array<{
		productId: string;
		code: string;
		name: string;
		unit: string;
		opening: number;
		inQty: number;
		outQty: number;
		closing: number;
		realSackCount: number;
		minimumStock: number;
		isLow: boolean;
	}>;
	movements: StockMovementLogRow[];
	totalRow: { opening: number; inQty: number; outQty: number; closing: number; totalSacks: number };
	pagination: Pagination;
	dataRange: DateRange;
};

export type ProductionReport = {
	summary: { totalKg: number; totalBatches: number };
	rows: Array<{
		id: string;
		date: Date;
		productName: string;
		quantityKg: number;
		batch: string;
	}>;
	totalRow: { totalKg: number; totalBatches: number };
	pagination: Pagination;
	dataRange: DateRange;
};

const PAGE_LIMIT = 20;

function dateCond<T extends { createdAt?: Date | null; sale_date?: Date | null; movement_date?: Date | null; production_date?: Date | null }>(col: any, start?: Date, end?: Date) {
	const clauses = [];
	if (start) clauses.push(gte(col, start));
	if (end) clauses.push(lte(col, end));
	return clauses.length ? and(...clauses) : undefined;
}

/**
 * Normalize MIN/MAX aggregate values returned by PostgreSQL drivers (often strings)
 * into valid Date objects for DateRange.
 */
function buildDateRange(minDate: Date | string | null | undefined, maxDate: Date | string | null | undefined): DateRange {
	if (!minDate || !maxDate) return null;
	const start = minDate instanceof Date ? minDate : new Date(minDate);
	const end = maxDate instanceof Date ? maxDate : new Date(maxDate);
	if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
	return { start, end };
}

export async function getSalesReport(f: { start?: Date; end?: Date; page?: number; limit?: number }): Promise<SalesReport> {
	const page = f.page ?? 1;
	const limit = f.limit ?? PAGE_LIMIT;

	const saleDateCond = dateCond(sales.sale_date, f.start, f.end);
	const actualSaleFilter = and(
		saleDateCond,
		sql`COALESCE(${sales.sale_number}, '') NOT LIKE 'TMB-%'`,
		sql`(${sales.buyer_name} IS NOT NULL OR COALESCE(${sales.total_payment}::numeric, 0) > 0)`
	);

	const [orderRows, saleRows] = await Promise.all([
		db.select({ id: orders.id, date: orders.createdAt, buyerName: orders.customerName, total: orders.totalAmount, status: orders.status })
			.from(orders)
			.where(dateCond(orders.createdAt, f.start, f.end))
			.orderBy(desc(orders.createdAt)),
		db.select({
			id: sales.id,
			date: sales.sale_date,
			buyerName: sales.buyer_name,
			saleNumber: sales.sale_number,
			netWeight: sales.net_weight,
			total: sales.total_payment,
			status: sales.status
		})
			.from(sales)
			.where(actualSaleFilter)
			.orderBy(desc(sales.sale_date))
	]);

	const ORDER_PAID = ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED'];
	const all: SalesReportRow[] = [
		...orderRows.map((r) => ({
			id: r.id,
			date: r.date ?? new Date(),
			buyerName: r.buyerName ?? '-',
			saleNumber: null,
			netWeight: null,
			type: 'order' as const,
			total: Number(r.total),
			status: r.status,
			isDraft: false,
			excluded: r.status === 'CANCELLED'
		})),
		...saleRows.map((r) => ({
			id: r.id,
			date: r.date ?? new Date(),
			buyerName: r.buyerName ?? '-',
			saleNumber: r.saleNumber ?? null,
			netWeight: r.netWeight ? Number(r.netWeight) : null,
			type: 'sale' as const,
			total: Number(r.total ?? 0),
			status: r.status,
			isDraft: r.status === 'draft',
			excluded: r.status === 'draft' || r.status === 'cancelled'
		}))
	].sort((a, b) => b.date.getTime() - a.date.getTime());

	const counted = all.filter((r) => !r.excluded);
	const totalValue = counted.reduce((s, r) => s + r.total, 0);
	const paidCount = counted.filter((r) => (r.type === 'order' && ORDER_PAID.includes(r.status)) || (r.type === 'sale' && r.status === 'confirmed')).length;
	const awaitingCount = counted.filter((r) => r.type === 'order' && r.status === 'APPROVED').length;
	const drafts = all.filter((r) => r.isDraft);
	const draftValue = drafts.reduce((s, r) => s + r.total, 0);

	const total = all.length;
	const totalPages = Math.ceil(total / limit);
	const offset = (page - 1) * limit;
	const rows = all.slice(offset, offset + limit);

	const dates = all.map((r) => r.date).filter((d) => d instanceof Date && !isNaN(d.getTime()));
	const dataRange: DateRange = dates.length ? { start: new Date(Math.min(...dates.map((d) => d.getTime()))), end: new Date(Math.max(...dates.map((d) => d.getTime()))) } : null;

	return { summary: { totalTransactions: counted.length, totalValue, paidCount, awaitingCount, draftCount: drafts.length, draftValue }, rows, totalRow: { count: counted.length, value: totalValue }, pagination: { page, limit, total, totalPages }, dataRange };
}

export async function getStockReport(f: { start?: Date; end?: Date; page?: number; limit?: number }): Promise<StockReport> {
	const page = f.page ?? 1;
	const limit = f.limit ?? PAGE_LIMIT;

	const sackWhere = f.end
		? and(eq(sales.status, 'confirmed'), lte(sales.sale_date, f.end))
		: eq(sales.status, 'confirmed');

	const [activeProducts, movements, openingRows, sackStats, dateRow, movementLogs] = await Promise.all([
		db.select({ id: products.id, code: products.code, name: products.name, unit: products.unit, minimumStock: products.minimumStock })
			.from(products).where(and(isNull(products.deletedAt), eq(products.isActive, true))).orderBy(products.name),
		db.select({
			productId: stockMovements.productId,
			inQty: sql<string>`COALESCE(SUM(CASE WHEN ${stockMovements.quantityChange} > 0 THEN ${stockMovements.quantityChange}::numeric ELSE 0 END), 0)`,
			outQty: sql<string>`COALESCE(SUM(CASE WHEN ${stockMovements.quantityChange} < 0 THEN ABS(${stockMovements.quantityChange}::numeric) ELSE 0 END), 0)`
		}).from(stockMovements).where(dateCond(stockMovements.movementDate, f.start, f.end)).groupBy(stockMovements.productId),
		f.start
			? db.select({
				productId: stockMovements.productId,
				opening: sql<string>`COALESCE(SUM(${stockMovements.quantityChange}::numeric), 0)`
			}).from(stockMovements).where(lt(stockMovements.movementDate, f.start)).groupBy(stockMovements.productId)
			: Promise.resolve([] as Array<{ productId: string; opening: string }>),
		db.select({
			productId: sales.product_id,
			saleNumber: sales.sale_number,
			sackCount: sql<number>`count(${saleItems.id})::int`
		})
			.from(sales)
			.leftJoin(saleItems, eq(sales.id, saleItems.sale_id))
			.where(sackWhere)
			.groupBy(sales.product_id, sales.sale_number),
		db.select({ minDate: sql<Date | string | null>`MIN(${stockMovements.movementDate})`, maxDate: sql<Date | string | null>`MAX(${stockMovements.movementDate})` }).from(stockMovements).where(dateCond(stockMovements.movementDate, f.start, f.end)),
		db.select({
			id: stockMovements.id,
			productId: stockMovements.productId,
			productName: products.name,
			productCode: products.code,
			movementDate: stockMovements.movementDate,
			movementType: stockMovements.movementType,
			quantityChange: stockMovements.quantityChange,
			note: stockMovements.note,
			reason: stockMovements.reason
		})
			.from(stockMovements)
			.innerJoin(products, eq(products.id, stockMovements.productId))
			.where(and(isNull(products.deletedAt), eq(products.isActive, true), dateCond(stockMovements.movementDate, f.start, f.end)))
			.orderBy(desc(stockMovements.movementDate), desc(stockMovements.createdAt))
	]);

	const sackMap = new Map<string, number>();
	for (const stat of sackStats) {
		if (stat.productId) {
			const current = sackMap.get(stat.productId) ?? 0;
			if (stat.saleNumber?.startsWith('TMB-')) {
				sackMap.set(stat.productId, current + Number(stat.sackCount || 0));
			} else if (stat.saleNumber?.startsWith('SALE-')) {
				sackMap.set(stat.productId, Math.max(0, current - Number(stat.sackCount || 0)));
			} else {
				sackMap.set(stat.productId, current + Number(stat.sackCount || 0));
			}
		}
	}

	const movementMap = new Map(movements.map((m) => [m.productId, m]));
	const openingMap = new Map(openingRows.map((o) => [o.productId, Number(o.opening ?? 0)]));

	const rows = activeProducts.map((p) => {
		const m = movementMap.get(p.id);
		const opening = openingMap.get(p.id) ?? 0;
		const inQty = Number(m?.inQty ?? 0);
		const outQty = Number(m?.outQty ?? 0);
		const closing = opening + inQty - outQty;
		const isFlour = (p.name || '').toLowerCase().includes('tepung') || (p.name || '').toLowerCase().includes('tapioka');
		const unit = isFlour ? 'kg' : (p.unit?.toLowerCase() || 'kg');
		const realSackCount = sackMap.get(p.id) ?? 0;
		return {
			productId: p.id,
			code: p.code,
			name: p.name,
			unit,
			opening,
			inQty,
			outQty,
			closing,
			realSackCount,
			minimumStock: p.minimumStock,
			isLow: closing < p.minimumStock
		};
	});
	const total = rows.length;
	const totalPages = Math.ceil(total / limit);
	const offset = (page - 1) * limit;
	const paginatedRows = rows.slice(offset, offset + limit);
	const dataRange: DateRange = buildDateRange(dateRow[0]?.minDate, dateRow[0]?.maxDate);
	const totalRow = rows.reduce(
		(acc, r) => ({
			opening: acc.opening + r.opening,
			inQty: acc.inQty + r.inQty,
			outQty: acc.outQty + r.outQty,
			closing: acc.closing + r.closing,
			totalSacks: acc.totalSacks + r.realSackCount
		}),
		{ opening: 0, inQty: 0, outQty: 0, closing: 0, totalSacks: 0 }
	);

	const mappedLogs: StockMovementLogRow[] = movementLogs.map((l) => ({
		id: l.id,
		productId: l.productId,
		productName: l.productName ?? '-',
		productCode: l.productCode ?? '-',
		movementDate: l.movementDate,
		movementType: l.movementType,
		quantityChange: Number(l.quantityChange ?? 0),
		note: l.note ?? null,
		reason: l.reason ?? null
	}));

	return { rows: paginatedRows, movements: mappedLogs, totalRow, pagination: { page, limit, total, totalPages }, dataRange };
}

export async function getProductionReport(f: { start?: Date; end?: Date; page?: number; limit?: number }): Promise<ProductionReport> {
	const page = f.page ?? 1;
	const limit = f.limit ?? PAGE_LIMIT;

	const [rows, dateRow] = await Promise.all([
		db.select({ id: productionEntries.id, date: productionEntries.productionDate, productName: products.name, quantityKg: productionEntries.quantityKg, batch: productionEntries.notes })
			.from(productionEntries)
			.innerJoin(products, eq(products.id, productionEntries.productId))
			.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), dateCond(productionEntries.productionDate, f.start, f.end)))
			.orderBy(desc(productionEntries.productionDate)),
		db.select({ minDate: sql<Date | string | null>`MIN(${productionEntries.productionDate})`, maxDate: sql<Date | string | null>`MAX(${productionEntries.productionDate})` })
			.from(productionEntries)
			.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), dateCond(productionEntries.productionDate, f.start, f.end)))
	]);

	const mapped = rows.map((r) => ({ id: r.id, date: r.date, productName: r.productName ?? '-', quantityKg: Number(r.quantityKg), batch: r.batch ?? '-' }));
	const totalKg = mapped.reduce((s, r) => s + r.quantityKg, 0);
	const total = mapped.length;
	const totalPages = Math.ceil(total / limit);
	const offset = (page - 1) * limit;
	const paginatedRows = mapped.slice(offset, offset + limit);
	const dataRange: DateRange = buildDateRange(dateRow[0]?.minDate, dateRow[0]?.maxDate);

	return { summary: { totalKg, totalBatches: total }, rows: paginatedRows, totalRow: { totalKg, totalBatches: total }, pagination: { page, limit, total, totalPages }, dataRange };
}

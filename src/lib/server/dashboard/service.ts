import { and, eq, gte, lte, sql, desc, isNull, inArray } from 'drizzle-orm';
import { db } from '../db';
import { user } from '../db/auth.schema';
import { orders, orderItems } from '../db/schema/order';
import { products, productCategories } from '../db/schema/product';
import { productionEntries } from '../db/schema/production';
import { cassavaReceipts } from '../db/schema/cassava';
import { stockMovements } from '../db/schema/stock';
import { sales } from '../db/schema/sales';
import { biayaOperasional } from '../db/schema/operational-cost';
import { getCassavaTargetKg } from '../production/service';

type Period = 'today' | 'week' | 'month';
const JKT_OFFSET_MS = 7 * 60 * 60 * 1000;
const PAID_ORDER_STATUSES = ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED'] as const;

export function buildTrendDates(period: Period, now = new Date()): string[] {
	const jktNow = new Date(now.getTime() + JKT_OFFSET_MS);
	const y = jktNow.getUTCFullYear();
	const m = jktNow.getUTCMonth();
	const d = jktNow.getUTCDate();
	const dates: string[] = [];

	if (period === 'today') {
		dates.push(new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10));
		return dates;
	}

	if (period === 'week') {
		const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
		const diffToMon = dow === 0 ? 6 : dow - 1;
		const mondayUtc = Date.UTC(y, m, d - diffToMon);
		for (let i = 0; i < 7; i++) {
			dates.push(new Date(mondayUtc + i * 86400000).toISOString().slice(0, 10));
		}
		return dates;
	}

	// month: 1st to last day of current month in Asia/Jakarta
	const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
	for (let day = 1; day <= daysInMonth; day++) {
		dates.push(new Date(Date.UTC(y, m, day)).toISOString().slice(0, 10));
	}
	return dates;
}

function jakartaDateExpr(col: any) {
	return sql<string>`TO_CHAR((${col} AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM-DD')`;
}

function confirmedOfflineSaleWhere(...extra: any[]) {
	return and(
		eq(sales.status, 'confirmed'),
		sql`COALESCE(${sales.sale_number}, '') NOT LIKE 'TMB-%'`,
		sql`(${sales.buyer_name} IS NOT NULL OR COALESCE(${sales.total_payment}::numeric, 0) > 0)`,
		...extra
	);
}

function getPeriodRange(period: Period): { start: Date; end: Date; prevStart: Date; prevEnd: Date } {
	const now = new Date();
	const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

	switch (period) {
		case 'today': {
			const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
			const prevStart = new Date(start.getTime() - 86400000);
			const prevEndClamped = new Date(prevStart.getTime() + 86399999);
			return { start, end, prevStart, prevEnd: prevEndClamped };
		}
		case 'week': {
			const dayOfWeek = now.getDay();
			const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
			const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
			const prevStart = new Date(start.getTime() - 7 * 86400000);
			const prevEndClamped = new Date(start.getTime() - 1);
			return { start, end, prevStart, prevEnd: prevEndClamped };
		}
		case 'month': {
			const start = new Date(now.getFullYear(), now.getMonth(), 1);
			const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
			const prevEndClamped = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
			return { start, end, prevStart, prevEnd: prevEndClamped };
		}
	}
}

export type DashboardData = {
	sales: { total: number; count: number; change: number | null };
	production: { totalKg: number; targetKg: number; percentage: number; count: number };
	stock: { totalSKU: number; criticalCount: number };
	revenue: { total: number; change: number | null; margin: number | null };
	totalUsers: number;
	salesTrend: Array<{ date: string; total: number; count: number }>;
	productionTrend: Array<{ date: string; totalKg: number }>;
	marginTrend: Array<{ date: string; total: number; revenue: number; cost: number; byProduct: Record<string, number> }>;
	recentTransactions: Array<{
		id: string; customerName: string | null; totalAmount: string;
		status: string; createdAt: Date | null; source: 'order' | 'sale';
	}>;
	stockAlerts: Array<{
		id: string; name: string; currentStock: number; minimumStock: number; code: string;
	}>;
	categoryDistribution: Array<{ category: string; total: number }>;
	marginPerProduct: Array<{ name: string; revenue: number; cost: number; profit: number; margin: number | null }>;
	details: {
		users: Array<{ id: string; name: string; email: string; role: string; createdAt: Date }>;
		sales: Array<{ id: string; invoice: string; customerName: string; type: 'Online' | 'Offline'; amount: number; date: Date | null; status: string }>;
		productions: Array<{ id: string; productName: string; quantityKg: number; cassavaUsedKg: number; yieldPct: number; date: Date; status: string }>;
		stocks: Array<{ id: string; name: string; code: string; unit: string; currentStock: number; minimumStock: number; status: 'Normal' | 'Kritis' }>;
		profit: {
			totalRevenue: number;
			totalCost: number;
			grossProfit: number;
			operationalCostTotal: number;
			netProfit: number;
			grossMarginPct: number;
			netMarginPct: number;
			marginPct: number | null;
			operationalCosts: Array<{ id: string; jenis: string; jumlah: number; tanggal: string; catatan: string | null }>;
			items: Array<{ name: string; soldQty: number; unit: string; revenue: number; cost: number; profit: number; marginPct: number | null }>;
		};
	};
};

export async function getDashboardData(periodStr: string): Promise<DashboardData> {
	const period = (periodStr === 'week' || periodStr === 'month') ? periodStr : 'today';
	const range = getPeriodRange(period);

	const [
		salesResult,
		prevSalesResult,
		productionResult,
		stockResult,
		criticalResult,
		salesTrendResult,
		productionTrendResult,
		marginTrendResult,
		transactionsResult,
		categoryResult,
	] = await Promise.allSettled([
		getSalesSummary(range.start, range.end),
		getSalesSummary(range.prevStart, range.prevEnd),
		getProductionSummary(range.start, range.end),
		getStockSummary(),
		getStockAlerts(),
		getSalesTrend(period),
		getProductionTrend(period),
		getMarginTrend(period),
		getRecentTransactions(),
		getCategoryDistribution(range.start, range.end),
	]);

	const sales = salesResult.status === 'fulfilled' ? salesResult.value : { total: 0, count: 0 };
	const prevSales = prevSalesResult.status === 'fulfilled' ? prevSalesResult.value : { total: 0, count: 0 };
	const production = productionResult.status === 'fulfilled' ? productionResult.value : { totalKg: 0, count: 0 };
	const stock = stockResult.status === 'fulfilled' ? stockResult.value : { totalSKU: 0, critical: [] };
	const criticalProducts = criticalResult.status === 'fulfilled' ? criticalResult.value : [];
	const salesTrend = salesTrendResult.status === 'fulfilled' ? salesTrendResult.value : [];
	const productionTrend = productionTrendResult.status === 'fulfilled' ? productionTrendResult.value : [];
	const marginTrend = marginTrendResult.status === 'fulfilled' ? marginTrendResult.value : [];
	const transactions = transactionsResult.status === 'fulfilled' ? transactionsResult.value : [];
	const categoryDist = categoryResult.status === 'fulfilled' ? categoryResult.value : [];
	let marginPerProductData: DashboardData['marginPerProduct'] = [];
	try {
		marginPerProductData = await getMarginPerProduct(range.start, range.end);
	} catch (err) {
		console.error('Failed to query marginPerProduct:', err);
	}

	const [userResult] = await Promise.allSettled([getTotalUsers()]);
	const totalUsers = userResult.status === 'fulfilled' ? userResult.value : 0;

	const salesChange = prevSales.total > 0 ? ((sales.total - prevSales.total) / prevSales.total) * 100 : null;
	const targetKg = await getCassavaTargetKg();
	const percentage = production.totalKg > 0 ? Math.round((production.totalKg / targetKg) * 100) : 0;

	const toJakartaYmd = (d: Date) =>
		new Date(d.getTime() + JKT_OFFSET_MS).toISOString().slice(0, 10);
	const startYmd = toJakartaYmd(range.start);
	const endYmd = toJakartaYmd(range.end);
	const prevStartYmd = toJakartaYmd(range.prevStart);
	const prevEndYmd = toJakartaYmd(range.prevEnd);

	let operationalCosts: Array<{
		id: string;
		jenis: string;
		jumlah: number;
		tanggal: string;
		catatan: string | null;
	}> = [];
	let prevOperationalCostTotal = 0;

	try {
		const [opCostsRows, prevOpCostsResult] = await Promise.all([
			db
				.select({
					id: biayaOperasional.id,
					jenis: biayaOperasional.jenis,
					jumlah: biayaOperasional.jumlah,
					tanggal: biayaOperasional.tanggal,
					catatan: biayaOperasional.catatan
				})
				.from(biayaOperasional)
				.where(
					and(
						isNull(biayaOperasional.deletedAt),
						gte(biayaOperasional.tanggal, startYmd),
						lte(biayaOperasional.tanggal, endYmd)
					)
				)
				.orderBy(desc(biayaOperasional.tanggal), desc(biayaOperasional.createdAt)),
			db
				.select({
					total: sql<string>`COALESCE(SUM(${biayaOperasional.jumlah}::numeric), 0)`
				})
				.from(biayaOperasional)
				.where(
					and(
						isNull(biayaOperasional.deletedAt),
						gte(biayaOperasional.tanggal, prevStartYmd),
						lte(biayaOperasional.tanggal, prevEndYmd)
					)
				)
		]);

		operationalCosts = opCostsRows.map((r) => ({
			id: r.id,
			jenis: r.jenis,
			jumlah: Number(r.jumlah || 0),
			tanggal: r.tanggal,
			catatan: r.catatan ?? null
		}));
		prevOperationalCostTotal = Number(prevOpCostsResult[0]?.total || 0);
	} catch (err) {
		console.error('Failed to query biaya_operasional:', err);
	}

	const operationalCostTotal = operationalCosts.reduce((sum, r) => sum + r.jumlah, 0);

	let cassavaCostTotal = 0;
	let prevCassavaCostTotal = 0;
	try {
		const [cassavaCostRow, prevCassavaCostRow] = await Promise.all([
			db
				.select({
					total: sql<string>`COALESCE(SUM(${cassavaReceipts.totalCost}::numeric), 0)`
				})
				.from(cassavaReceipts)
				.where(
					and(
						isNull(cassavaReceipts.deletedAt),
						gte(cassavaReceipts.receiptDate, range.start),
						lte(cassavaReceipts.receiptDate, range.end)
					)
				),
			db
				.select({
					total: sql<string>`COALESCE(SUM(${cassavaReceipts.totalCost}::numeric), 0)`
				})
				.from(cassavaReceipts)
				.where(
					and(
						isNull(cassavaReceipts.deletedAt),
						gte(cassavaReceipts.receiptDate, range.prevStart),
						lte(cassavaReceipts.receiptDate, range.prevEnd)
					)
				)
		]);
		cassavaCostTotal = Number(cassavaCostRow[0]?.total || 0);
		prevCassavaCostTotal = Number(prevCassavaCostRow[0]?.total || 0);
	} catch (err) {
		console.error('Failed to query cassavaReceipts cost:', err);
	}
	const grossProfit = sales.total - cassavaCostTotal;
	const profitTotal = grossProfit - operationalCostTotal;
	const prevProfitTotal = prevSales.total - prevCassavaCostTotal - prevOperationalCostTotal;
	const profitChange = prevProfitTotal > 0 ? ((profitTotal - prevProfitTotal) / prevProfitTotal) * 100 : null;
	const grossMarginPct = sales.total > 0 ? Math.round((grossProfit / sales.total) * 1000) / 10 : 0;
	const netMarginPct = sales.total > 0 ? Math.round((profitTotal / sales.total) * 1000) / 10 : 0;
	const marginPct = sales.total > 0 ? netMarginPct : null;

	let details: Awaited<ReturnType<typeof getDashboardDetails>> = {
		users: [],
		sales: [],
		productions: [],
		stocks: [],
		profit: {
			totalRevenue: sales.total,
			totalCost: cassavaCostTotal,
			grossProfit,
			marginPct: null,
			items: []
		}
	};
	try {
		details = await getDashboardDetails(range.start, range.end);
	} catch (err) {
		console.error('Failed to query dashboardDetails:', err);
	}
	const detailsWithProfit: DashboardData['details'] = {
		...details,
		profit: {
			...details.profit,
			totalRevenue: sales.total,
			totalCost: cassavaCostTotal,
			grossProfit,
			operationalCostTotal,
			netProfit: profitTotal,
			grossMarginPct,
			netMarginPct,
			operationalCosts
		}
	};

	return {
		sales: { total: sales.total, count: sales.count, change: salesChange },
		production: { totalKg: production.totalKg, targetKg, percentage, count: production.count },
		stock: { totalSKU: stock.totalSKU, criticalCount: criticalProducts.length },
		revenue: { total: profitTotal, change: profitChange, margin: marginPct },
		totalUsers,
		salesTrend,
		productionTrend,
		marginTrend,
		recentTransactions: transactions,
		stockAlerts: criticalProducts,
		categoryDistribution: categoryDist,
		marginPerProduct: marginPerProductData,
		details: detailsWithProfit,
	};
}

export async function getDashboardDataWithMargins(periodStr: string): Promise<DashboardData> {
	return await getDashboardData(periodStr);
}

async function getSalesSummary(start: Date, end: Date) {
	// Online orders (PAID & fulfilled)
	const ordersResult = await db.select({
		total: sql<string>`COALESCE(SUM(total_amount::numeric), 0)`,
		count: sql<number>`COUNT(*)`,
	}).from(orders)
		.where(and(inArray(orders.status, [...PAID_ORDER_STATUSES]), gte(orders.createdAt, start), lte(orders.createdAt, end)))
		.limit(1);

	// Offline sales (confirmed)
	const salesResult = await db.select({
		total: sql<string>`COALESCE(SUM(total_payment::numeric), 0)`,
		count: sql<number>`COUNT(*)`,
	}).from(sales)
		.where(confirmedOfflineSaleWhere(gte(sales.sale_date, start), lte(sales.sale_date, end)))
		.limit(1);

	return {
		total: Number(ordersResult[0]?.total || 0) + Number(salesResult[0]?.total || 0),
		count: Number(ordersResult[0]?.count || 0) + Number(salesResult[0]?.count || 0)
	};
}

async function getProductionSummary(start: Date, end: Date) {
	const result = await db.select({
		totalKg: sql<string>`COALESCE(SUM(cassava_used_kg), 0)`,
		count: sql<number>`COUNT(*)`,
	}).from(productionEntries)
		.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), gte(productionEntries.productionDate, start), lte(productionEntries.productionDate, end)))
		.limit(1);
	return { totalKg: Number(result[0]?.totalKg || 0), count: Number(result[0]?.count || 0) };
}

async function getStockSummary() {
	const activeProducts = await db.select({ count: sql<number>`COUNT(*)` })
		.from(products)
		.where(and(isNull(products.deletedAt), eq(products.isActive, true)))
		.limit(1);

	const activeCount = Number(activeProducts[0]?.count || 0);

	const criticalProducts = await getStockAlerts();
	return { totalSKU: activeCount, critical: criticalProducts };
}

async function getStockAlerts() {
	const allProducts = await db.select({
		id: products.id,
		name: products.name,
		code: products.code,
		minimumStock: products.minimumStock,
		currentStock: sql<string>`COALESCE(SUM(${stockMovements.quantityChange}), 0)`,
	})
		.from(products)
		.leftJoin(stockMovements, eq(stockMovements.productId, products.id))
		.where(and(isNull(products.deletedAt), eq(products.isActive, true)))
		.groupBy(products.id)
		.having(sql`COALESCE(SUM(${stockMovements.quantityChange}), 0) < ${products.minimumStock}`);

	return allProducts.map(p => ({
		id: p.id,
		name: p.name,
		code: p.code,
		currentStock: Number(p.currentStock),
		minimumStock: p.minimumStock,
	}));
}

export async function getSalesTrend(period: Period) {
	const dates = buildTrendDates(period);
	const windowStart = new Date(dates[0] + 'T00:00:00+07:00');
	const orderDateCol = jakartaDateExpr(orders.createdAt);
	const saleDateCol = jakartaDateExpr(sales.sale_date);

	const [ordersTrend, salesTrend] = await Promise.all([
		db.select({
			date: orderDateCol,
			total: sql<string>`COALESCE(SUM(total_amount::numeric), 0)`,
			count: sql<number>`COUNT(*)`,
		})
			.from(orders)
			.where(and(inArray(orders.status, [...PAID_ORDER_STATUSES]), gte(orders.createdAt, windowStart)))
			.groupBy(orderDateCol),
		db.select({
			date: saleDateCol,
			total: sql<string>`COALESCE(SUM(total_payment::numeric), 0)`,
			count: sql<number>`COUNT(*)`,
		})
			.from(sales)
			.where(confirmedOfflineSaleWhere(gte(sales.sale_date, windowStart)))
			.groupBy(saleDateCol)
	]);

	// Merge both trends by date, filling 0 for days without sales
	const merged = new Map<string, { total: number; count: number }>();
	for (const r of ordersTrend) {
		const existing = merged.get(r.date) || { total: 0, count: 0 };
		existing.total += Number(r.total);
		existing.count += Number(r.count);
		merged.set(r.date, existing);
	}
	for (const r of salesTrend) {
		const existing = merged.get(r.date) || { total: 0, count: 0 };
		existing.total += Number(r.total);
		existing.count += Number(r.count);
		merged.set(r.date, existing);
	}

	return dates.map((date) => ({
		date,
		total: merged.get(date)?.total ?? 0,
		count: merged.get(date)?.count ?? 0,
	}));
}

export async function getProductionTrend(period: Period) {
	const dates = buildTrendDates(period);
	const windowStart = new Date(dates[0] + 'T00:00:00+07:00');
	const prodDateCol = jakartaDateExpr(productionEntries.productionDate);

	const result = await db.select({
		date: prodDateCol,
		totalKg: sql<string>`COALESCE(SUM(cassava_used_kg), 0)`,
	})
		.from(productionEntries)
		.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), gte(productionEntries.productionDate, windowStart)))
		.groupBy(prodDateCol);

	const byDate = new Map(result.map((r) => [r.date, Number(r.totalKg)]));
	return dates.map((date) => ({
		date,
		totalKg: byDate.get(date) ?? 0,
	}));
}

async function getRecentTransactions() {
	const orderResults = await db
		.select({
			id: orders.id,
			customerName: orders.customerName,
			totalAmount: orders.totalAmount,
			status: orders.status,
			createdAt: orders.createdAt
		})
		.from(orders)
		.where(inArray(orders.status, ['PAID', 'PENDING', 'PROCESSING', 'SHIPPED', 'COMPLETED']))
		.orderBy(desc(orders.createdAt))
		.limit(8);

	return orderResults.map((r) => ({
		id: r.id,
		customerName: r.customerName,
		totalAmount: r.totalAmount,
		status: Number(r.totalAmount || 0) <= 0 ? 'TANPA_NILAI' : r.status,
		createdAt: r.createdAt,
		source: 'order' as const
	}));
}

async function getCategoryDistribution(start: Date, end: Date) {
	const result = await db.select({
		category: productCategories.name,
		total: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric * ${orderItems.unitPrice}::numeric), 0)`,
	})
		.from(orderItems)
		.innerJoin(orders, eq(orders.id, orderItems.orderId))
		.innerJoin(products, eq(products.id, orderItems.productId))
		.innerJoin(productCategories, eq(productCategories.id, products.categoryId!))
		.where(and(eq(orders.status, 'PAID'), gte(orders.createdAt, start), lte(orders.createdAt, end)))
		.groupBy(productCategories.name);

	return result.map(r => ({ category: r.category, total: Number(r.total) }));
}

async function queryProductMarginAggregates(start: Date, end: Date) {
	const [onlineRows, offlineRows] = await Promise.all([
		db.select({
			name: products.name,
			unit: products.unit,
			soldQty: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric), 0)`,
			revenue: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric * ${orderItems.unitPrice}::numeric), 0)`,
			cost: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric * COALESCE(${products.costPrice}::numeric, 0)), 0)`,
		})
			.from(orderItems)
			.innerJoin(orders, eq(orders.id, orderItems.orderId))
			.innerJoin(products, eq(products.id, orderItems.productId))
			.where(and(inArray(orders.status, [...PAID_ORDER_STATUSES]), gte(orders.createdAt, start), lte(orders.createdAt, end)))
			.groupBy(products.name, products.unit),
		db.select({
			name: sql<string>`COALESCE(${products.name}, 'Tepung Tapioka')`,
			unit: sql<string>`COALESCE(${products.unit}, 'kg')`,
			soldQty: sql<string>`COALESCE(SUM(${sales.net_weight}::numeric), 0)`,
			revenue: sql<string>`COALESCE(SUM(${sales.total_payment}::numeric), 0)`,
			cost: sql<string>`COALESCE(SUM(${sales.net_weight}::numeric * COALESCE(${products.costPrice}::numeric, 0)), 0)`,
		})
			.from(sales)
			.leftJoin(products, eq(products.id, sales.product_id))
			.where(confirmedOfflineSaleWhere(gte(sales.sale_date, start), lte(sales.sale_date, end)))
			.groupBy(products.name, products.unit)
	]);

	const merged = new Map<string, { name: string; unit: string; soldQty: number; revenue: number; cost: number }>();
	for (const r of [...onlineRows, ...offlineRows]) {
		const key = r.name || 'Tepung Tapioka';
		const prev = merged.get(key) ?? { name: key, unit: r.unit || 'kg', soldQty: 0, revenue: 0, cost: 0 };
		prev.soldQty += Number(r.soldQty || 0);
		prev.revenue += Number(r.revenue || 0);
		prev.cost += Number(r.cost || 0);
		merged.set(key, prev);
	}
	return Array.from(merged.values());
}

async function getPeriodHppPerKg(start: Date, end: Date): Promise<number> {
	const [[cassavaRow], [prodRow]] = await Promise.all([
		db.select({
			totalCost: sql<string>`COALESCE(SUM(${cassavaReceipts.totalCost}::numeric), 0)`
		})
			.from(cassavaReceipts)
			.where(and(isNull(cassavaReceipts.deletedAt), gte(cassavaReceipts.receiptDate, start), lte(cassavaReceipts.receiptDate, end)))
			.limit(1),
		db.select({
			totalFlourKg: sql<string>`COALESCE(SUM(COALESCE(${productionEntries.tapiocaFlourResult}, ${productionEntries.quantityKg})::numeric), 0)`
		})
			.from(productionEntries)
			.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), gte(productionEntries.productionDate, start), lte(productionEntries.productionDate, end)))
			.limit(1)
	]);

	const cassavaCost = Number(cassavaRow?.totalCost || 0);
	const totalFlourKg = Number(prodRow?.totalFlourKg || 0);
	return totalFlourKg > 0 ? cassavaCost / totalFlourKg : 0;
}

async function getMarginSummary(start: Date, end: Date) {
	const [items, rawHppPerKg] = await Promise.all([
		queryProductMarginAggregates(start, end),
		getPeriodHppPerKg(start, end)
	]);
	const revenue = items.reduce((s, r) => s + r.revenue, 0);
	const productCost = items.reduce((s, r) => s + r.cost, 0);
	const totalSoldKg = items.reduce((s, r) => s + r.soldQty, 0);
	const hpp = Math.round(totalSoldKg * rawHppPerKg) + productCost;
	return { revenue, hpp, rawHppPerKg, productCost };
}

export async function getMarginPerProduct(start: Date, end: Date) {
	const [aggregates, activeProducts, cassavaCostRow] = await Promise.all([
		queryProductMarginAggregates(start, end),
		db.select({ name: products.name })
			.from(products)
			.where(and(isNull(products.deletedAt), eq(products.isActive, true))),
		db
			.select({
				total: sql<string>`COALESCE(SUM(${cassavaReceipts.totalCost}::numeric), 0)`
			})
			.from(cassavaReceipts)
			.where(
				and(
					isNull(cassavaReceipts.deletedAt),
					gte(cassavaReceipts.receiptDate, start),
					lte(cassavaReceipts.receiptDate, end)
				)
			)
	]);

	const map = new Map(aggregates.map((a) => [a.name, a]));
	for (const p of activeProducts) {
		if (!map.has(p.name)) {
			map.set(p.name, { name: p.name, unit: 'kg', soldQty: 0, revenue: 0, cost: 0 });
		}
	}

	const rows = Array.from(map.values());
	const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
	const totalCassavaCost = Number(cassavaCostRow[0]?.total || 0);

	const mapped = rows.map((r) => {
		const allocatedCost =
			totalRevenue > 0 ? Math.round((r.revenue / totalRevenue) * totalCassavaCost) : 0;
		const profit = r.revenue - allocatedCost;
		return {
			name: r.name,
			revenue: r.revenue,
			cost: allocatedCost,
			profit,
			margin: r.revenue > 0 ? Math.round((profit / r.revenue) * 100 * 10) / 10 : 0,
		};
	});

	mapped.sort((a, b) => b.profit - a.profit || b.revenue - a.revenue);
	return mapped;
}

export async function getMarginTrend(period: Period) {
	const dates = buildTrendDates(period);
	const windowStart = new Date(dates[0] + 'T00:00:00+07:00');
	const orderDateCol = jakartaDateExpr(orders.createdAt);
	const saleDateCol = jakartaDateExpr(sales.sale_date);
	const cassavaDateCol = jakartaDateExpr(cassavaReceipts.receiptDate);
	const prodDateCol = jakartaDateExpr(productionEntries.productionDate);

	const [onlineDaily, offlineDaily, cassavaDaily, prodDaily] = await Promise.all([
		db.select({
			date: orderDateCol,
			name: products.name,
			soldQty: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric), 0)`,
			revenue: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric * ${orderItems.unitPrice}::numeric), 0)`,
			cost: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric * COALESCE(${products.costPrice}::numeric, 0)), 0)`,
		})
			.from(orderItems)
			.innerJoin(orders, eq(orders.id, orderItems.orderId))
			.innerJoin(products, eq(products.id, orderItems.productId))
			.where(and(inArray(orders.status, [...PAID_ORDER_STATUSES]), gte(orders.createdAt, windowStart)))
			.groupBy(orderDateCol, products.name),
		db.select({
			date: saleDateCol,
			name: sql<string>`COALESCE(${products.name}, 'Tepung Tapioka')`,
			soldQty: sql<string>`COALESCE(SUM(${sales.net_weight}::numeric), 0)`,
			revenue: sql<string>`COALESCE(SUM(${sales.total_payment}::numeric), 0)`,
			cost: sql<string>`COALESCE(SUM(${sales.net_weight}::numeric * COALESCE(${products.costPrice}::numeric, 0)), 0)`,
		})
			.from(sales)
			.leftJoin(products, eq(products.id, sales.product_id))
			.where(confirmedOfflineSaleWhere(gte(sales.sale_date, windowStart)))
			.groupBy(saleDateCol, products.name),
		db.select({
			date: cassavaDateCol,
			totalCost: sql<string>`COALESCE(SUM(${cassavaReceipts.totalCost}::numeric), 0)`
		})
			.from(cassavaReceipts)
			.where(and(isNull(cassavaReceipts.deletedAt), gte(cassavaReceipts.receiptDate, windowStart)))
			.groupBy(cassavaDateCol),
		db.select({
			date: prodDateCol,
			totalFlourKg: sql<string>`COALESCE(SUM(COALESCE(${productionEntries.tapiocaFlourResult}, ${productionEntries.quantityKg})::numeric), 0)`
		})
			.from(productionEntries)
			.where(and(eq(productionEntries.status, 'CONFIRMED'), isNull(productionEntries.deletedAt), gte(productionEntries.productionDate, windowStart)))
			.groupBy(prodDateCol)
	]);

	const cassavaByDate = new Map(cassavaDaily.map((c) => [c.date, Number(c.totalCost || 0)]));
	const flourByDate = new Map(prodDaily.map((p) => [p.date, Number(p.totalFlourKg || 0)]));
	const dayMap = new Map<string, { revenue: number; productCost: number; prodRev: Record<string, number>; prodCost: Record<string, number>; prodQty: Record<string, number> }>();

	for (const r of [...onlineDaily, ...offlineDaily]) {
		const rev = Number(r.revenue || 0);
		const cst = Number(r.cost || 0);
		const qty = Number(r.soldQty || 0);
		const prodName = r.name || 'Tepung Tapioka';
		const entry = dayMap.get(r.date) ?? { revenue: 0, productCost: 0, prodRev: {}, prodCost: {}, prodQty: {} };
		entry.revenue += rev;
		entry.productCost += cst;
		entry.prodRev[prodName] = (entry.prodRev[prodName] ?? 0) + rev;
		entry.prodCost[prodName] = (entry.prodCost[prodName] ?? 0) + cst;
		entry.prodQty[prodName] = (entry.prodQty[prodName] ?? 0) + qty;
		dayMap.set(r.date, entry);
	}

	return dates.map((date) => {
		const entry = dayMap.get(date);
		const dayCassavaCost = cassavaByDate.get(date) ?? 0;
		const dayFlourKg = flourByDate.get(date) ?? 0;
		const dayHppPerKg = dayFlourKg > 0 ? dayCassavaCost / dayFlourKg : 0;

		const revenue = entry?.revenue ?? 0;
		let hpp = 0;
		const byProduct: Record<string, number> = {};

		if (entry) {
			for (const [prodName, prodRev] of Object.entries(entry.prodRev)) {
				const prodQty = entry.prodQty[prodName] ?? 0;
				const prodHpp = Math.round(prodQty * dayHppPerKg) + (entry.prodCost[prodName] ?? 0);
				hpp += prodHpp;
				byProduct[prodName] = Math.max(0, prodRev - prodHpp);
			}
		}

		const total = Math.max(0, revenue - hpp);
		return {
			date,
			total,
			revenue,
			cost: hpp,
			byProduct,
		};
	});
}

async function getTotalUsers(): Promise<number> {
	const result = await db.select({ count: sql<number>`COUNT(*)` })
		.from(user)
		.limit(1);
	return Number(result[0]?.count || 0);
}

async function getDashboardDetails(start: Date, end: Date) {
	// 1. Registered Users
	const usersData = await db.select({
		id: user.id,
		name: user.name,
		email: user.email,
		role: user.role,
		createdAt: user.createdAt,
	})
		.from(user)
		.orderBy(desc(user.createdAt))
		.limit(100);

	// 2. Sales in Period (Online PAID + Offline Confirmed)
	const onlineOrders = await db.select({
		id: orders.id,
		customerName: orders.customerName,
		totalAmount: orders.totalAmount,
		createdAt: orders.createdAt,
		status: orders.status,
	})
		.from(orders)
		.where(and(eq(orders.status, 'PAID'), gte(orders.createdAt, start), lte(orders.createdAt, end)))
		.orderBy(desc(orders.createdAt))
		.limit(100);

	const offlineSales = await db.select({
		id: sales.id,
		saleNumber: sales.sale_number,
		buyerName: sales.buyer_name,
		totalPayment: sales.total_payment,
		saleDate: sales.sale_date,
		status: sales.status,
	})
		.from(sales)
		.where(confirmedOfflineSaleWhere(gte(sales.sale_date, start), lte(sales.sale_date, end)))
		.orderBy(desc(sales.sale_date))
		.limit(100);

	const salesList = [
		...onlineOrders.map(o => ({
			id: o.id,
			invoice: `#${o.id.slice(0, 8)}`,
			customerName: o.customerName || 'Pelanggan Online',
			type: 'Online' as const,
			amount: Number(o.totalAmount),
			date: o.createdAt,
			status: 'Lunas',
		})),
		...offlineSales.map(s => ({
			id: s.id,
			invoice: s.saleNumber || `#${s.id.slice(0, 8)}`,
			customerName: s.buyerName || 'Pembeli Offline',
			type: 'Offline' as const,
			amount: Number(s.totalPayment || 0),
			date: s.saleDate,
			status: 'Terkonfirmasi',
		})),
	];
	salesList.sort((a, b) => {
		const timeA = a.date ? new Date(a.date).getTime() : 0;
		const timeB = b.date ? new Date(b.date).getTime() : 0;
		return timeB - timeA;
	});

	// 3. Productions in Period
	const productionsData = await db.select({
		id: productionEntries.id,
		productName: products.name,
		quantityKg: productionEntries.quantityKg,
		cassavaUsedKg: productionEntries.cassavaUsedKg,
		yieldPercentage: productionEntries.yieldPercentage,
		productionDate: productionEntries.productionDate,
		status: productionEntries.status,
	})
		.from(productionEntries)
		.innerJoin(products, eq(products.id, productionEntries.productId))
		.where(and(eq(productionEntries.status, 'CONFIRMED'), gte(productionEntries.productionDate, start), lte(productionEntries.productionDate, end)))
		.orderBy(desc(productionEntries.productionDate))
		.limit(100);

	const productionsList = productionsData.map(p => ({
		id: p.id,
		productName: p.productName,
		quantityKg: Number(p.quantityKg || 0),
		cassavaUsedKg: Number(p.cassavaUsedKg || 0),
		yieldPct: Number(p.yieldPercentage || 0),
		date: p.productionDate,
		status: p.status,
	}));

	// 4. Current Stock of all active products
	const allProductsStock = await db.select({
		id: products.id,
		name: products.name,
		code: products.code,
		unit: products.unit,
		minimumStock: products.minimumStock,
		currentStock: sql<string>`COALESCE(SUM(${stockMovements.quantityChange}), 0)`,
	})
		.from(products)
		.leftJoin(stockMovements, eq(stockMovements.productId, products.id))
		.where(and(isNull(products.deletedAt), eq(products.isActive, true)))
		.groupBy(products.id)
		.orderBy(products.name);

	const stocksList = allProductsStock.map(p => {
		const cur = Number(p.currentStock);
		return {
			id: p.id,
			name: p.name,
			code: p.code,
			unit: p.unit,
			currentStock: cur,
			minimumStock: p.minimumStock,
			status: (cur < p.minimumStock ? 'Kritis' : 'Normal') as 'Normal' | 'Kritis',
		};
	});

	// 5. Detailed Profit Analysis
	const marginAggregates = await queryProductMarginAggregates(start, end);

	let totalRevenue = 0;
	let totalCost = 0;
	const profitItems = marginAggregates.map(m => {
		const rev = m.revenue;
		const cst = m.cost;
		const prof = rev - cst;
		totalRevenue += rev;
		totalCost += cst;
		return {
			name: m.name,
			soldQty: m.soldQty,
			unit: m.unit,
			revenue: rev,
			cost: cst,
			profit: prof,
			marginPct: rev > 0 ? Math.round((prof / rev) * 100 * 10) / 10 : null,
		};
	});

	const grossProfit = totalRevenue - totalCost;
	const overallMarginPct = totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 100 * 10) / 10 : null;

	return {
		users: usersData,
		sales: salesList,
		productions: productionsList,
		stocks: stocksList,
		profit: {
			totalRevenue,
			totalCost,
			grossProfit,
			marginPct: overallMarginPct,
			items: profitItems,
		},
	};
}

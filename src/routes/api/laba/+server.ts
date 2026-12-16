import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { and, eq, gte, lte, isNull, inArray, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders, orderItems } from '$lib/server/db/schema/order';
import { biayaOperasional } from '$lib/server/db/schema/operational-cost';
import { calculateSoldProductionCost } from '$lib/server/production/fifo';

const PAID_STATUSES = ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED'] as const;

export const GET: RequestHandler = async (event) => {
	if (!event.locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const period = event.url.searchParams.get('period') || 'today';
	const now = new Date();
	const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
	let start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	if (period === 'week') {
		const day = now.getDay();
		const diff = day === 0 ? 6 : day - 1;
		start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
	} else if (period === 'month') {
		start = new Date(now.getFullYear(), now.getMonth(), 1);
	}

	const items = await db
		.select({
			orderId: orders.id,
			totalAmount: orders.totalAmount,
			quantity: orderItems.quantity,
			jumlahKg: orderItems.jumlahKg,
			unitPrice: orderItems.unitPrice,
			hppPerKgSnapshot: orderItems.hppPerKgSnapshot
		})
		.from(orderItems)
		.innerJoin(orders, eq(orderItems.orderId, orders.id))
		.where(
			and(
				inArray(orders.status, [...PAID_STATUSES]),
				gte(orders.createdAt, start),
				lte(orders.createdAt, end)
			)
		);

	const uniqueOrders = new Set(items.map((i) => i.orderId));
	const totalPenjualan = items.reduce(
		(sum, i) => sum + Number(i.quantity || 0) * Number(i.unitPrice || 0),
		0
	);

	const costCalc = calculateSoldProductionCost(
		items.map((i) => ({
			jumlahKg: Number(i.jumlahKg ?? i.quantity ?? 0),
			hppPerKgSnapshot: i.hppPerKgSnapshot !== null ? Number(i.hppPerKgSnapshot) : null
		}))
	);

	const JKT_OFFSET_MS = 7 * 60 * 60 * 1000;
	const startYmd = new Date(start.getTime() + JKT_OFFSET_MS).toISOString().slice(0, 10);
	const endYmd = new Date(end.getTime() + JKT_OFFSET_MS).toISOString().slice(0, 10);

	const opCostRes = await db
		.select({
			total: sql<string>`COALESCE(SUM(${biayaOperasional.jumlah}::numeric), 0)`
		})
		.from(biayaOperasional)
		.where(
			and(
				isNull(biayaOperasional.deletedAt),
				gte(biayaOperasional.tanggal, startYmd),
				lte(biayaOperasional.tanggal, endYmd)
			)
		);

	const biayaOperasionalTotal = Number(opCostRes[0]?.total || 0);
	const isComplete = costCalc.biayaProduksiTerjual !== null;
	const labaKotor = isComplete ? totalPenjualan - costCalc.biayaProduksiTerjual! : null;
	const labaBersih = labaKotor !== null ? labaKotor - biayaOperasionalTotal : null;

	return json({
		period,
		totalPenjualan,
		biayaProduksiTerjual: costCalc.biayaProduksiTerjual,
		jumlahItemBelumLengkap: costCalc.jumlahItemBelumLengkap,
		totalKgTerjual: costCalc.totalKgTerjual,
		jumlahPesananLunas: uniqueOrders.size,
		biayaOperasional: biayaOperasionalTotal,
		labaKotor,
		labaBersih,
		alasanBelumLengkap: isComplete
			? null
			: `${costCalc.jumlahItemBelumLengkap} item pesanan belum memiliki snapshot HPP per kg`
	});
};

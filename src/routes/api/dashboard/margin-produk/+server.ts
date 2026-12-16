import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { and, eq, gte, lte, inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { orders, orderItems } from '$lib/server/db/schema/order';

const PAID_STATUSES = ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED'] as const;

export const GET: RequestHandler = async (event) => {
	if (!event.locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const periode = event.url.searchParams.get('periode') || event.url.searchParams.get('period') || 'today';
	const now = new Date();
	const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
	let start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	if (periode === 'week') {
		const day = now.getDay();
		const diff = day === 0 ? 6 : day - 1;
		start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
	} else if (periode === 'month') {
		start = new Date(now.getFullYear(), now.getMonth(), 1);
	}

	const rows = await db
		.select({
			productId: orderItems.productId,
			productName: orderItems.productName,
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

	const map = new Map<
		string,
		{
			produkId: string;
			nama: string;
			totalPenjualan: number;
			kgTerjual: number;
			biayaProduksiTerjual: number;
			belumLengkap: boolean;
		}
	>();

	for (const r of rows) {
		const id = r.productId || r.productName;
		const existing = map.get(id) ?? {
			produkId: id,
			nama: r.productName,
			totalPenjualan: 0,
			kgTerjual: 0,
			biayaProduksiTerjual: 0,
			belumLengkap: false
		};

		const qty = Number(r.quantity || 0);
		const kg = Number(r.jumlahKg ?? r.quantity ?? 0);
		const rev = qty * Number(r.unitPrice || 0);

		existing.totalPenjualan += rev;
		existing.kgTerjual += kg;

		if (r.hppPerKgSnapshot === null || r.hppPerKgSnapshot === undefined) {
			existing.belumLengkap = true;
		} else {
			existing.biayaProduksiTerjual += kg * Number(r.hppPerKgSnapshot);
		}

		map.set(id, existing);
	}

	const result = Array.from(map.values()).map((item) => {
		const biaya = item.belumLengkap ? null : Math.round(item.biayaProduksiTerjual * 100) / 100;
		const hppPerKgRata =
			biaya !== null && item.kgTerjual > 0
				? Math.round((biaya / item.kgTerjual) * 100) / 100
				: null;
		const labaKotor =
			biaya !== null ? Math.round((item.totalPenjualan - biaya) * 100) / 100 : null;
		const marginKotorPersen =
			labaKotor !== null && item.totalPenjualan > 0
				? Math.round((labaKotor / item.totalPenjualan) * 1000) / 10
				: null;

		return {
			produkId: item.produkId,
			nama: item.nama,
			totalPenjualan: item.totalPenjualan,
			kgTerjual: Math.round(item.kgTerjual * 100) / 100,
			hppPerKgRata,
			biayaProduksiTerjual: biaya,
			labaKotor,
			marginKotorPersen,
			belumLengkap: item.belumLengkap
		};
	});

	return json(result);
};

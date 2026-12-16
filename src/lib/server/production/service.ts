import { and, eq, gte, lte, isNull, or, sql, desc, asc, type SQL } from 'drizzle-orm';
import { db } from '../db';
import { products } from '../db/schema/product';
import { productionEntries, konsumsiSingkongBatch } from '../db/schema/production';
import { cassavaReceipts } from '../db/schema/cassava';
import { authLogs } from '../db/schema/auth-logs';
import { allocateCassavaFIFO, calculateBatchHpp, InsufficientCassavaError } from './fifo';
import { createProductionSchema, productionQuerySchema } from './validation';
import type { CreateProductionInput, ProductionQuery } from './validation';

export async function getAvailableCassavaKg(): Promise<number> {
	const [row] = await db
		.select({
			total: sql<string>`COALESCE(SUM(${cassavaReceipts.sisaKg}::numeric), 0)`
		})
		.from(cassavaReceipts)
		.where(isNull(cassavaReceipts.deletedAt));
	return Number(row?.total || 0);
}

export async function createProduction(input: CreateProductionInput, userId?: string) {
	const data = createProductionSchema.parse(input);
	const date = data.productionDate ? new Date(data.productionDate) : new Date();
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	const isLate = date < today;

	const cassavaKg = data.cassavaUsedKg || 0;
	if (cassavaKg > 0) {
		const availableKg = await getAvailableCassavaKg();
		if (cassavaKg > availableKg) {
			throw new InsufficientCassavaError(cassavaKg, availableKg);
		}
	}
	let calculatedYield = data.yieldPercentage;
	if (!calculatedYield && cassavaKg > 0 && data.quantityKg > 0) {
		calculatedYield = Math.round((data.quantityKg / cassavaKg) * 100 * 10) / 10;
	}
	const tapiocaResult = data.quantityKg;

	const [entry] = await db.insert(productionEntries).values({
		productId: data.productId,
		quantityKg: String(data.quantityKg),
		cassavaUsedKg: data.cassavaUsedKg ? String(data.cassavaUsedKg) : null,
		yieldPercentage: calculatedYield ? String(calculatedYield) : null,
		tapiocaFlourResult: String(tapiocaResult),
		productionDate: date,
		notes: data.notes,
		isLateEntry: isLate,
		createdByUserId: userId,
		status: 'DRAFT'
	}).returning();

	// Catatan Alur 2: Produksi Harian hanya mencatat batch/estimasi olahan singkong & rendemen.
	// Penambahan stok fisik gudang secara resmi dilakukan melalui modul Penimbangan Tepung.

	return entry;
}

export async function updateProduction(
	id: string,
	input: {
		productId?: string;
		quantityKg?: number;
		cassavaUsedKg?: number;
		yieldPercentage?: number;
		productionDate?: string;
		notes?: string;
	},
	userId?: string
) {
	const [existing] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, id), isNull(productionEntries.deletedAt))).limit(1);
	if (!existing) throw new Error('Entry produksi tidak ditemukan');

	const date = input.productionDate ? new Date(input.productionDate) : existing.productionDate;
	const newQuantity = input.quantityKg !== undefined ? input.quantityKg : Number(existing.quantityKg);
	const newCassava = input.cassavaUsedKg !== undefined ? input.cassavaUsedKg : (existing.cassavaUsedKg ? Number(existing.cassavaUsedKg) : null);
	
	let calculatedYield = input.yieldPercentage;
	if (!calculatedYield && newCassava && newCassava > 0 && newQuantity > 0) {
		calculatedYield = Math.round((newQuantity / newCassava) * 100 * 10) / 10;
	}

	const oldQuantity = Number(existing.quantityKg);
	const diff = newQuantity - oldQuantity;

	const [updated] = await db.update(productionEntries)
		.set({
			productId: input.productId ?? existing.productId,
			quantityKg: String(newQuantity),
			tapiocaFlourResult: String(newQuantity),
			cassavaUsedKg: newCassava ? String(newCassava) : null,
			yieldPercentage: calculatedYield ? String(calculatedYield) : (existing.yieldPercentage ? String(existing.yieldPercentage) : null),
			productionDate: date,
			notes: input.notes !== undefined ? input.notes : existing.notes,
			updatedAt: new Date()
		})
		.where(eq(productionEntries.id, id))
		.returning();

	return updated;
}

export async function confirmTodayProduction(userId?: string) {
	return await db.transaction(async (tx) => {
		const drafts = await tx
			.select()
			.from(productionEntries)
			.where(and(eq(productionEntries.status, 'DRAFT'), isNull(productionEntries.deletedAt)))
			.orderBy(asc(productionEntries.productionDate), asc(productionEntries.createdAt));

		const confirmedList = [];
		const now = new Date();

		for (const entry of drafts) {
			const singkongKg = Number(entry.cassavaUsedKg ?? 0);
			const hasilTepungKg = Number(entry.tapiocaFlourResult ?? entry.quantityKg ?? 0);
			const biayaTambahan = Number(entry.biayaTambahan ?? 0);

			let totalBiaya = 0;
			if (singkongKg > 0) {
				const lots = await tx
					.select()
					.from(cassavaReceipts)
					.where(and(isNull(cassavaReceipts.deletedAt), sql`${cassavaReceipts.sisaKg}::numeric > 0`))
					.orderBy(asc(cassavaReceipts.receiptDate), asc(cassavaReceipts.createdAt));

				const { allocations, totalBiaya: biaya } = allocateCassavaFIFO(
					lots.map((l) => ({
						id: l.id,
						sisaKg: Number(l.sisaKg),
						hargaPerKg: Number(l.pricePerKg),
						receiptDate: l.receiptDate,
						createdAt: l.createdAt
					})),
					singkongKg
				);
				totalBiaya = biaya;

				for (const alloc of allocations) {
					await tx
						.update(cassavaReceipts)
						.set({ sisaKg: String(alloc.remainingSisaKg), updatedAt: now })
						.where(eq(cassavaReceipts.id, alloc.penerimaanId));

					await tx.insert(konsumsiSingkongBatch).values({
						produksiId: entry.id,
						penerimaanId: alloc.penerimaanId,
						kg: String(alloc.kg),
						hargaPerKg: String(alloc.hargaPerKg),
						biaya: String(alloc.biaya)
					});
				}
			}

			const hpp = calculateBatchHpp({
				biayaBahan: totalBiaya,
				biayaTambahan,
				hasilTepungKg,
				singkongDiprosesKg: singkongKg
			});

			const [updated] = await tx
				.update(productionEntries)
				.set({
					status: 'CONFIRMED',
					biayaBahan: String(totalBiaya),
					hppPerKg: hpp.hppPerKg !== null ? String(hpp.hppPerKg) : null,
					hitungStatus: hpp.hitungStatus,
					confirmedByUserId: userId,
					confirmedAt: now,
					updatedAt: now
				})
				.where(eq(productionEntries.id, entry.id))
				.returning();

			confirmedList.push(updated);

			await tx.insert(authLogs).values({
				userId: userId ?? null,
				email: 'system',
				event: 'login_success',
				metadata: {
					action: 'production_confirm',
					produksiId: entry.id,
					biayaBahan: totalBiaya,
					hppPerKg: hpp.hppPerKg,
					hitungStatus: hpp.hitungStatus
				}
			});
		}

		return confirmedList;
	});
}

export async function reverseProduction(id: string, userId?: string) {
	return await db.transaction(async (tx) => {
		const [existing] = await tx
			.select()
			.from(productionEntries)
			.where(and(eq(productionEntries.id, id), isNull(productionEntries.deletedAt)))
			.limit(1);

		if (!existing) throw new Error('Entry produksi tidak ditemukan');
		if (existing.status !== 'CONFIRMED') throw new Error('Hanya batch CONFIRMED yang dapat dibatalkan');

		const now = new Date();
		const allocations = await tx
			.select()
			.from(konsumsiSingkongBatch)
			.where(and(eq(konsumsiSingkongBatch.produksiId, id), isNull(konsumsiSingkongBatch.deletedAt)));

		for (const alloc of allocations) {
			await tx
				.update(cassavaReceipts)
				.set({
					sisaKg: sql`${cassavaReceipts.sisaKg}::numeric + ${Number(alloc.kg)}`,
					updatedAt: now
				})
				.where(eq(cassavaReceipts.id, alloc.penerimaanId));

			await tx
				.update(konsumsiSingkongBatch)
				.set({ deletedAt: now })
				.where(eq(konsumsiSingkongBatch.id, alloc.id));
		}

		const [reverted] = await tx
			.update(productionEntries)
			.set({
				status: 'DRAFT',
				biayaBahan: null,
				hppPerKg: null,
				hitungStatus: 'belum_dihitung',
				confirmedByUserId: null,
				confirmedAt: null,
				updatedAt: now
			})
			.where(eq(productionEntries.id, id))
			.returning();

		await tx.insert(authLogs).values({
			userId: userId ?? null,
			email: 'system',
			event: 'login_success',
			metadata: {
				action: 'production_reverse',
				produksiId: id
			}
		});

		return reverted;
	});
}

export async function deleteProduction(id: string, userId?: string) {
	const [existing] = await db.select().from(productionEntries).where(and(eq(productionEntries.id, id), isNull(productionEntries.deletedAt))).limit(1);
	if (!existing) throw new Error('Entry produksi tidak ditemukan');

	// Soft delete entry produksi
	await db.update(productionEntries).set({ deletedAt: new Date() }).where(eq(productionEntries.id, id));
}

export async function listProductions(query: ProductionQuery) {
	const q = productionQuerySchema.parse(query);
	const conditions: SQL<unknown>[] = [isNull(productionEntries.deletedAt)];
	if (q.productId) conditions.push(eq(productionEntries.productId, q.productId));
	if (q.startDate) conditions.push(gte(productionEntries.productionDate, new Date(q.startDate)));
	if (q.endDate) conditions.push(lte(productionEntries.productionDate, new Date(q.endDate)));
	if (q.status !== 'all') conditions.push(eq(productionEntries.status, q.status));

	const where = conditions.length > 0 ? and(...conditions) : undefined;
	const offset = (q.page - 1) * q.limit;
	const orderFn = q.order === 'desc' ? desc : asc;

	const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(productionEntries).where(where);
	const total = Number(countResult.count);

	const rows = await db.select({
		id: productionEntries.id,
		productId: productionEntries.productId,
		quantityKg: productionEntries.quantityKg,
		productionDate: productionEntries.productionDate,
		status: productionEntries.status,
		notes: productionEntries.notes,
		isLateEntry: productionEntries.isLateEntry,
		createdAt: productionEntries.createdAt,
		confirmedAt: productionEntries.confirmedAt,
		cassavaUsedKg: productionEntries.cassavaUsedKg,
		yieldPercentage: productionEntries.yieldPercentage,
		tapiocaFlourResult: productionEntries.tapiocaFlourResult,
		productName: products.name,
		productCode: products.code
	})
		.from(productionEntries)
		.leftJoin(products, eq(products.id, productionEntries.productId))
		.where(where)
		.orderBy(orderFn(productionEntries[q.sort]))
		.limit(q.limit)
		.offset(offset);

	return {
		items: rows.map((r) => ({ ...r, quantityKg: Number(r.quantityKg), cassavaUsedKg: r.cassavaUsedKg ? Number(r.cassavaUsedKg) : null, yieldPercentage: r.yieldPercentage ? Number(r.yieldPercentage) : null, tapiocaFlourResult: r.tapiocaFlourResult ? Number(r.tapiocaFlourResult) : null })),
		pagination: { total, page: q.page, limit: q.limit, totalPages: Math.ceil(total / q.limit) }
	};
}

export async function getCassavaTargetKg(): Promise<number> {
	const TAPIOCA_FLOUR_TARGET_KG = 4000;
	const result = await db.select({
		avgYield: sql<number>`COALESCE(AVG(yield_percentage), 0)`,
	})
		.from(productionEntries)
		.where(and(eq(productionEntries.status, 'CONFIRMED'), sql`yield_percentage IS NOT NULL`))
		.limit(1);

	const avgYield = Number(result[0]?.avgYield || 0);
	if (avgYield > 0) {
		return Math.round(TAPIOCA_FLOUR_TARGET_KG / (avgYield / 100));
	}
	return Math.round(TAPIOCA_FLOUR_TARGET_KG / 0.25);
}

export async function getTodaySummary() {
	const [result] = await db.select({
		totalKg: sql<string>`COALESCE(SUM(cassava_used_kg), 0)`,
		draftCount: sql<number>`COUNT(*) FILTER (WHERE status = 'DRAFT')`,
		confirmedCount: sql<number>`COUNT(*) FILTER (WHERE status = 'CONFIRMED')`
	})
		.from(productionEntries)
		.where(isNull(productionEntries.deletedAt));

	const targetKg = await getCassavaTargetKg();
	const totalKg = Number(result?.totalKg || 0);

	return {
		totalKg,
		targetKg,
		percentage: Math.min(Math.round((totalKg / targetKg) * 100), 100),
		draftCount: Number(result?.draftCount || 0),
		confirmedCount: Number(result?.confirmedCount || 0)
	};
}

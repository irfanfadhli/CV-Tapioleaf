import { error, fail } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';
import * as stockService from '$lib/server/stock/service';
import * as productService from '$lib/server/product/service';
import { db } from '$lib/server/db';
import { cassavaReceipts } from '$lib/server/db/schema/cassava';
import { productionEntries } from '$lib/server/db/schema/production';
import { products } from '$lib/server/db/schema/product';
import { sales, saleItems } from '$lib/server/db/schema/sales';
import { orders, orderItems } from '$lib/server/db/schema/order';
import { sql, eq, isNull, and, inArray } from 'drizzle-orm';

export const load: PageServerLoad = async (event) => {
	try {
		const query = Object.fromEntries(event.url.searchParams) as Record<string, string>;
		const result = await stockService.getAllCurrentStock(query as any);
		const allProducts = await productService.listProducts({ search: '', status: 'all', page: 1, limit: 50, sort: 'name', order: 'asc' } as any);
		const [cassavaIn] = await db.select({ total: sql<string>`COALESCE(SUM(final_weight::numeric), 0)` }).from(cassavaReceipts).where(isNull(cassavaReceipts.deletedAt)).limit(1);
		const [cassavaOut] = await db.select({ total: sql<string>`COALESCE(SUM(cassava_used_kg::numeric), 0)` }).from(productionEntries).where(isNull(productionEntries.deletedAt)).limit(1);
		const cassavaStock = Math.max(0, Number(cassavaIn?.total || 0) - Number(cassavaOut?.total || 0));

		// Total stok tepung tapioka dihitung langsung dari akumulasi stok produk tepung (dalam satuan dasar kg)
		const totalTapiocaStockKg = (result.items || []).reduce((sum, item: any) => {
			const name = (item.productName || item.name || '').toLowerCase();
			if (name.includes('tepung') || name.includes('tapioka')) {
				return sum + Number(item.currentStock || 0);
			}
			return sum;
		}, 0);

		// Hitung jumlah karung riil dari data timbangan tepung yang berstatus confirmed
		// 1) Ambil dari item penjualan/timbangan karung
		const sackStats = await db
			.select({
				productId: sales.product_id,
				saleNumber: sales.sale_number,
				sackCount: sql<number>`count(${saleItems.id})::int`
			})
			.from(sales)
			.leftJoin(saleItems, eq(sales.id, saleItems.sale_id))
			.where(eq(sales.status, 'confirmed'))
			.groupBy(sales.product_id, sales.sale_number);

		// 2) Hitung total karung per produk
		const sackMap = new Map<string, number>();
		for (const stat of sackStats) {
			if (stat.productId) {
				const current = sackMap.get(stat.productId) ?? 0;
				// Jika dokumen penimbangan masuk (TMB-), bertambah karungnya
				if (stat.saleNumber?.startsWith('TMB-')) {
					sackMap.set(stat.productId, current + Number(stat.sackCount || 0));
				}
				// Jika dokumen penjualan (SALE-), berkurang karungnya
				else if (stat.saleNumber?.startsWith('SALE-')) {
					sackMap.set(stat.productId, Math.max(0, current - Number(stat.sackCount || 0)));
				} else {
					// Fallback jika ada kode lain tapi status confirmed
					sackMap.set(stat.productId, current + Number(stat.sackCount || 0));
				}
			}
		}

		// 3) Kurangi jumlah karung dari pesanan online/offline yang sudah lunas
		const paidOrderSacks = await db
			.select({
				productId: orderItems.productId,
				qty: sql<string>`COALESCE(SUM(${orderItems.quantity}::numeric), 0)`
			})
			.from(orderItems)
			.innerJoin(orders, eq(orderItems.orderId, orders.id))
			.where(inArray(orders.status, ['PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED']))
			.groupBy(orderItems.productId);

		for (const row of paidOrderSacks) {
			if (row.productId) {
				const current = sackMap.get(row.productId) ?? 0;
				sackMap.set(row.productId, Math.max(0, current - Math.round(Number(row.qty || 0))));
			}
		}

		const itemsWithSacks = (result.items || []).map((item: any) => {
			const realSackCount = sackMap.get(item.id) ?? 0;
			return {
				...item,
				realSackCount
			};
		});

		return {
			items: itemsWithSacks,
			pagination: result.pagination,
			products: allProducts.items,
			query,
			sort: query.sort || 'name',
			order: query.order || 'asc',
			cassavaStock,
			totalTapiocaStockKg
		};
	} catch (e) {
		console.error('Gudang load error:', e);
		throw error(500, String(e));
	}
};

export const actions: Actions = {
	deleteStock: async (event) => {
		const formData = await event.request.formData();
		const productId = formData.get('productId')?.toString() ?? '';
		if (!productId) return fail(400, { message: 'ID tidak valid' });
		try {
			// Reset stok produk di gudang menjadi 0 (menggunakan stock movement penyesuaian/reset)
			// Produk di manajemen produk TETAP ADA (tidak dihapus)
			const currentStock = await stockService.getCurrentStock(productId);
			if (currentStock !== 0) {
				await stockService.addMovement({
					productId,
					quantityChange: -currentStock,
					movementType: 'ADJUSTMENT',
					reason: 'Pengosongan/reset stok gudang manual',
					note: 'Reset stok gudang ke 0'
				}, event.locals.user?.id);
			}
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Gagal mengosongkan stok' });
		}
		return { success: true };
	},

	create: async (event) => {
		const formData = await event.request.formData();
		let qty = Number(formData.get('quantityChange')?.toString() ?? '0');
		const movementType = formData.get('movementType')?.toString() ?? 'MANUAL_IN';
		const productId = formData.get('productId')?.toString() ?? '';
		const reason = formData.get('reason')?.toString()?.trim() || '';
		const note = formData.get('note')?.toString()?.trim() || '';

		if (!productId) {
			return fail(400, { message: 'Produk wajib dipilih' });
		}
		if (qty <= 0) {
			return fail(400, { message: 'Jumlah kuantitas harus lebih dari 0' });
		}

		// Ambil data produk untuk cek apakah produk tepung
		const [product] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
		const isFlourProduct = product && ((product.name || '').toLowerCase().includes('tepung') || (product.name || '').toLowerCase().includes('tapioka'));

		// Aturan Alur 2 untuk produk tepung:
		// 1. Stok Masuk: Input manual biasa dinonaktifkan. Hanya boleh koreksi (ADJUSTMENT) dengan alasan jelas.
		if (isFlourProduct && movementType === 'MANUAL_IN') {
			return fail(400, {
				message: 'Stok masuk untuk tepung tapioka hanya dicatat melalui modul Penimbangan Tepung atau via Penyesuaian/Koreksi.'
			});
		}

		// 2. Jika tipe ADJUSTMENT / koreksi, alasan wajib diisi (minimal 10 karakter)
		if (movementType === 'ADJUSTMENT' && (!reason || reason.length < 10)) {
			return fail(400, {
				message: 'Alasan penyesuaian/koreksi stok wajib diisi minimal 10 karakter.'
			});
		}

		// 3. Stok Keluar: jika produk tepung, pilihan alasan dibatasi ke Rusak, Sampel, atau Koreksi.
		// Penjualan komersial dicatat melalui modul Penjualan / Pesanan.
		if (movementType === 'MANUAL_OUT') {
			if (isFlourProduct) {
				const allowedReasons = ['Rusak', 'Sampel', 'Koreksi'];
				const selectedCategory = formData.get('outCategory')?.toString() || '';
				if (!allowedReasons.includes(selectedCategory)) {
					return fail(400, {
						message: 'Pengeluaran stok tepung manual dibatasi hanya untuk: Rusak, Sampel, atau Koreksi. Penjualan dicatat via Pesanan/Penjualan.'
					});
				}
			}
			qty = -qty;
		}

		const combinedReason = reason || (formData.get('outCategory')?.toString() ? `Pengeluaran: ${formData.get('outCategory')?.toString()}` : undefined);
		const input = {
			productId,
			quantityChange: qty,
			movementType,
			movementDate: formData.get('movementDate')?.toString() || undefined,
			note: note || undefined,
			reason: combinedReason
		} as any;

		try {
			await stockService.addMovement(input, event.locals.user?.id);
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Gagal mencatat stok' });
		}
		return { success: true, message: 'Pergerakan stok berhasil dicatat' };
	}
};

import { fail, redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';
import { z } from 'zod';
import * as orderService from '$lib/server/order/service';

const channelSchema = z.object({
	saluran: z.enum(['online', 'offline']).default('offline'),
	ongkir: z.coerce.number().int().min(0, 'Ongkir tidak boleh negatif').default(0)
});

const LIMIT_OPTIONS = [10, 25, 50, 100] as const;

export const load: PageServerLoad = async (event) => {
	if (!event.locals.user) throw redirect(303, '/login');

	const activeProducts = await orderService.getActiveProductsForOrder();

	const cursor = event.url.searchParams.get('cursor') || undefined;
	const dir = (event.url.searchParams.get('dir') === 'prev' ? 'prev' : 'next') as 'next' | 'prev';
	const rawLimit = Number(event.url.searchParams.get('limit') || 25);
	const limit = LIMIT_OPTIONS.includes(rawLimit as never) ? rawLimit : 25;
	const status = event.url.searchParams.get('status') || 'all';
	const saluran = event.url.searchParams.get('saluran') || 'all';
	const search = event.url.searchParams.get('search') || undefined;

	const result = await orderService.getAdminOrdersCursor({ search, status, limit, cursor, dir });
	const filteredItems =
		saluran === 'online' || saluran === 'offline'
			? result.items.filter((o: any) => (o.saluran || 'offline') === saluran)
			: result.items;
	const total = await orderService.getOrderCount(search, status);

	return {
		orders: filteredItems,
		activeProducts,
		status,
		saluran,
		search,
		limit,
		total,
		nextCursor: result.nextCursor,
		prevCursor: result.prevCursor,
		hasNext: result.hasNext,
		hasPrev: result.hasPrev
	};
};

export const actions: Actions = {
	cancel: async (event) => {
		if (!event.locals.user) return fail(401, { message: 'Silakan login terlebih dahulu' });
		
		const formData = await event.request.formData();
		const orderId = formData.get('orderId')?.toString() ?? '';
		const reason = (formData.get('cancellationReason')?.toString() || formData.get('reason')?.toString() || '').trim();
		
		if (!orderId) return fail(400, { message: 'ID pesanan tidak valid' });
		
		try {
			await orderService.cancelOrder(orderId, 'ADMIN', reason || undefined);
			return { success: true, message: 'Pesanan berhasil dibatalkan' };
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Gagal membatalkan pesanan' });
		}
	},
	approve: async (event) => {
		if (!event.locals.user) return fail(401, { message: 'Silakan login terlebih dahulu' });
		
		const formData = await event.request.formData();
		const orderId = formData.get('orderId')?.toString() ?? '';
		
		if (!orderId) return fail(400, { message: 'ID pesanan tidak valid' });
		
		try {
			const result = await orderService.approveOrder(orderId, event.url.origin);
			return { success: true, invoiceUrl: result.invoiceUrl, message: result.message };
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Gagal menyetujui pesanan' });
		}
	},
	createOffline: async (event) => {
		if (!event.locals.user) return fail(401, { message: 'Silakan login terlebih dahulu' });

		const formData = await event.request.formData();
		const customerName = formData.get('customerName')?.toString().trim() || '';
		const customerPhone = formData.get('customerPhone')?.toString().trim() || undefined;
		const customerAddress = formData.get('customerAddress')?.toString().trim() || undefined;
		const notes = formData.get('notes')?.toString().trim() || undefined;
		const itemsJson = formData.get('items')?.toString() || '[]';
		const parsedChannel = channelSchema.safeParse({
			saluran: formData.get('saluran')?.toString() || 'offline',
			ongkir: formData.get('ongkir')?.toString() || '0'
		});
		if (!parsedChannel.success) {
			return fail(400, { message: parsedChannel.error.issues[0]?.message || 'Saluran/ongkir tidak valid' });
		}
		const saluran = parsedChannel.data.saluran;
		const ongkir = saluran === 'online' ? parsedChannel.data.ongkir : 0;

		if (!customerName) {
			return fail(400, { message: 'Nama pelanggan wajib diisi' });
		}

		if (/\d/.test(customerName)) {
			return fail(400, { message: 'Nama pelanggan tidak boleh mengandung angka' });
		}

		if (customerPhone && (/[a-zA-Z]/.test(customerPhone) || !/^(\+62|62|0)[0-9]{7,14}$/.test(customerPhone))) {
			return fail(400, { message: 'Nomor telepon tidak valid dan tidak boleh mengandung huruf' });
		}

		let items: Array<{ productId: string; quantity: number }> = [];
		try {
			items = JSON.parse(itemsJson);
		} catch {
			return fail(400, { message: 'Format data item tidak valid' });
		}

		if (!items || items.length === 0) {
			return fail(400, { message: 'Pilih minimal satu produk' });
		}

		for (const it of items) {
			if (!it.quantity || Number(it.quantity) <= 0) {
				return fail(400, { message: 'Jumlah produk tidak boleh minus atau 0' });
			}
		}

		try {
			const result = await orderService.createOfflineCashOrder({
				customerName,
				customerPhone,
				customerAddress,
				notes,
				saluran,
				ongkir,
				items
			});

			return {
				success: true,
				message: `Pesanan offline tunai senilai Rp ${Number(result.totalAmount).toLocaleString('id-ID')} berhasil dibuat dan berstatus LUNAS.`
			};
		} catch (e) {
			return fail(400, { message: e instanceof Error ? e.message : 'Gagal membuat pesanan offline' });
		}
	}
};

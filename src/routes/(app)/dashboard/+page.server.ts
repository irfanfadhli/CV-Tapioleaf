import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { biayaOperasional, OPERATIONAL_COST_TYPES } from '$lib/server/db/schema/operational-cost';
import { authLogs } from '$lib/server/db/schema/auth-logs';
import { getDashboardDataWithMargins } from '$lib/server/dashboard/service';

const addOperationalCostSchema = z.object({
	jenis: z.enum(OPERATIONAL_COST_TYPES, {
		message: 'Jenis biaya harus dipilih'
	}),
	jumlah: z.coerce
		.number({ message: 'Jumlah harus berupa angka' })
		.positive('Jumlah biaya harus lebih dari 0'),
	tanggal: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal tidak valid (YYYY-MM-DD)'),
	catatan: z
		.string()
		.max(255, 'Catatan maksimal 255 karakter')
		.optional()
		.transform((v) => (v && v.trim() ? v.trim() : null))
});

const deleteOperationalCostSchema = z.object({
	id: z.string().min(1, 'ID biaya tidak valid')
});

export const load: PageServerLoad = async (event) => {
	if (!event.locals.user) throw redirect(303, '/login');

	const period = event.url.searchParams.get('period') || 'today';
	if (!['today', 'week', 'month'].includes(period)) {
		throw redirect(303, '/dashboard');
	}

	const data = await getDashboardDataWithMargins(period);
	return { data, period, user: event.locals.user };
};

export const actions: Actions = {
	addOperationalCost: async (event) => {
		if (!event.locals.user) return fail(401, { error: 'Silakan login terlebih dahulu' });

		const formData = await event.request.formData();
		const parsed = addOperationalCostSchema.safeParse({
			jenis: formData.get('jenis'),
			jumlah: formData.get('jumlah'),
			tanggal: formData.get('tanggal'),
			catatan: formData.get('catatan') ?? undefined
		});

		if (!parsed.success) {
			const firstError = parsed.error.issues[0]?.message || 'Data biaya operasional tidak valid';
			return fail(400, { error: firstError });
		}

		const { jenis, jumlah, tanggal, catatan } = parsed.data;
		const [inserted] = await db
			.insert(biayaOperasional)
			.values({
				jenis,
				jumlah: String(jumlah),
				tanggal,
				catatan,
				createdBy: event.locals.user.id
			})
			.returning({ id: biayaOperasional.id });

		await db.insert(authLogs).values({
			userId: event.locals.user.id,
			email: event.locals.user.email,
			event: 'login_success',
			metadata: {
				action: 'biaya_operasional_create',
				id: inserted?.id,
				jenis,
				jumlah,
				tanggal
			}
		});

		return { success: true };
	},

	deleteOperationalCost: async (event) => {
		if (!event.locals.user) return fail(401, { error: 'Silakan login terlebih dahulu' });

		const formData = await event.request.formData();
		const parsed = deleteOperationalCostSchema.safeParse({
			id: formData.get('id')
		});

		if (!parsed.success) {
			return fail(400, { error: 'ID biaya tidak valid' });
		}

		const now = new Date();
		await db
			.update(biayaOperasional)
			.set({ deletedAt: now, updatedAt: now })
			.where(eq(biayaOperasional.id, parsed.data.id));

		await db.insert(authLogs).values({
			userId: event.locals.user.id,
			email: event.locals.user.email,
			event: 'login_success',
			metadata: {
				action: 'biaya_operasional_delete',
				id: parsed.data.id
			}
		});

		return { success: true };
	}
};

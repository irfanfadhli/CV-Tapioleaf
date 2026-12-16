import { redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';
import { env } from '$env/dynamic/private';
import * as orderService from '$lib/server/order/service';

export const load: PageServerLoad = async (event) => {
	if (!event.locals.user) throw redirect(303, '/login');
	let order = await orderService.getOrder(event.params.id);
	if (order.userId && order.userId !== event.locals.user.id) {
		throw redirect(303, '/orders');
	}

	if (order.status === 'PENDING' && order.xenditInvoiceId && env.XENDIT_SECRET_KEY) {
		try {
			const auth = Buffer.from(`${env.XENDIT_SECRET_KEY}:`).toString('base64');
			const res = await fetch(`https://api.xendit.co/v2/invoices/${order.xenditInvoiceId}`, {
				headers: { Authorization: `Basic ${auth}` }
			});
			if (res.ok) {
				const inv = await res.json();
				if (inv.status === 'PAID' || inv.status === 'SETTLED') {
					await orderService.handleXenditCallback(order.id, order.xenditInvoiceId, 'PAID');
					order = await orderService.getOrder(event.params.id);
				}
			}
		} catch (err) {
			console.error('Failed to sync Xendit invoice status:', err);
		}
	}

	return { order };
};

export const actions: Actions = {};

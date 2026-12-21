import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { products, productCategories } from '$lib/server/db/schema/product';
import { stockMovements } from '$lib/server/db/schema/stock';
import { sales, saleItems } from '$lib/server/db/schema/sales';
import { sql, eq, isNull, asc, and } from 'drizzle-orm';
import { optimizeImageUrl } from '$lib/utils';

export const load: PageServerLoad = async (event) => {
	event.setHeaders({
		'Cache-Control': 'public, max-age=60, stale-while-revalidate=300'
	});

	try {
		const items = await db.select({
		id: products.id,
		code: products.code,
		name: products.name,
		description: products.description,
		price: products.price,
		unit: products.unit,
		imageUrl: products.imageUrl,
		label: products.label,
		categoryId: products.categoryId,
		categoryName: productCategories.name,
		currentStock: sql<number>`COALESCE(SUM(${stockMovements.quantityChange}), 0)`
	})
		.from(products)
		.leftJoin(stockMovements, eq(stockMovements.productId, products.id))
		.leftJoin(productCategories, eq(products.categoryId, productCategories.id))
		.where(and(isNull(products.deletedAt), eq(products.isActive, true)))
		.groupBy(products.id, productCategories.name)
		.orderBy(asc(products.name))
		.limit(50);

	const categories = await db.select({
		id: productCategories.id,
		name: productCategories.name
	})
		.from(productCategories)
		.where(eq(productCategories.isActive, true))
		.orderBy(asc(productCategories.name));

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

	const sackMap = new Map<string, number>();
	for (const stat of sackStats) {
		if (stat.productId) {
			const current = sackMap.get(stat.productId) ?? 0;
			if (stat.saleNumber?.startsWith('TMB-')) {
				sackMap.set(stat.productId, current + Number(stat.sackCount || 0));
			} else {
				sackMap.set(stat.productId, current - Number(stat.sackCount || 0));
			}
		}
	}

	return {
		items: items.map(i => {
			const isFlour = (i.name || '').toLowerCase().includes('tepung') || (i.name || '').toLowerCase().includes('tapioka');
			return {
				...i,
				unit: isFlour ? 'kg' : (i.unit?.toLowerCase() || 'kg'),
				imageUrl: optimizeImageUrl(i.imageUrl),
				currentStock: Number(i.currentStock),
				totalSacks: Math.max(0, sackMap.get(i.id) ?? 0),
				label: i.label ?? null,
				categoryName: i.categoryName ?? null
			};
		}),
		categories,
		user: event.locals.user ? { name: event.locals.user.name, email: event.locals.user.email, role: event.locals.user.role } : null
	};
	} catch (err) {
		console.error('Failed to load landing page data:', err);
		return {
			items: [],
			categories: [],
			user: event.locals.user ? { name: event.locals.user.name, email: event.locals.user.email, role: event.locals.user.role } : null
		};
	}
};

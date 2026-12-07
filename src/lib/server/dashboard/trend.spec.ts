import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSelectResults: Array<Array<Record<string, unknown>>> = [];

function createChain() {
	const resultPromise = Promise.resolve(mockSelectResults.shift() ?? []);
	const chain: any = {
		from: () => chain,
		innerJoin: () => chain,
		leftJoin: () => chain,
		where: () => chain,
		groupBy: () => chain,
		orderBy: () => chain,
		having: () => chain,
		limit: () => chain,
		then: resultPromise.then.bind(resultPromise),
		catch: resultPromise.catch.bind(resultPromise),
		finally: resultPromise.finally.bind(resultPromise),
	};
	return chain;
}

vi.mock('../db', () => ({
	db: {
		select: () => createChain(),
	},
}));

vi.mock('../production/service', () => ({
	getCassavaTargetKg: async () => 10000,
}));

import {
	buildTrendDates,
	getSalesTrend,
	getProductionTrend,
	getMarginTrend,
	getMarginPerProduct,
} from './service';

describe('Dashboard continuous trend dates & zero-fill behavior', () => {
	beforeEach(() => {
		mockSelectResults.length = 0;
	});

	it('buildTrendDates returns 7 continuous days for today/week and 30 days for month in Asia/Jakarta', () => {
		const fixedNow = new Date('2026-12-02T09:00:00Z'); // 16:00 WIB on 2026-12-02
		const weekDates = buildTrendDates('today', fixedNow);
		expect(weekDates).toHaveLength(7);
		expect(weekDates[0]).toBe('2026-11-26');
		expect(weekDates[6]).toBe('2026-12-02');

		const monthDates = buildTrendDates('month', fixedNow);
		expect(monthDates).toHaveLength(30);
		expect(monthDates[0]).toBe('2026-11-03');
		expect(monthDates[29]).toBe('2026-12-02');
	});

	it('getSalesTrend fills 0 on inactive days so chart rises on sales days and drops on 0-sales days', async () => {
		const dates = buildTrendDates('today');
		const activeDay = dates[5];
		const inactiveToday = dates[6];

		mockSelectResults.push([{ date: activeDay, total: '50000', count: 1 }]);
		mockSelectResults.push([{ date: activeDay, total: '100000', count: 1 }]);

		const trend = await getSalesTrend('today');
		expect(trend).toHaveLength(7);
		expect(trend.find((d) => d.date === activeDay)?.total).toBe(150000);
		expect(trend.find((d) => d.date === inactiveToday)?.total).toBe(0);
	});

	it('getProductionTrend fills 0 on inactive days so chart drops when no production occurs', async () => {
		const dates = buildTrendDates('today');
		const activeDay = dates[5];
		const inactiveToday = dates[6];

		mockSelectResults.push([{ date: activeDay, totalKg: '4000' }]);

		const trend = await getProductionTrend('today');
		expect(trend).toHaveLength(7);
		expect(trend.find((d) => d.date === activeDay)?.totalKg).toBe(4000);
		expect(trend.find((d) => d.date === inactiveToday)?.totalKg).toBe(0);
	});

	it('getMarginTrend and getMarginPerProduct include offline sales and fill 0 when no sales occur', async () => {
		const dates = buildTrendDates('today');
		const activeDay = dates[5];
		const inactiveToday = dates[6];

		mockSelectResults.push([{ date: activeDay, name: 'Tepung Tapioka Premium', revenue: '50000', cost: '20000' }]);
		mockSelectResults.push([{ date: activeDay, name: 'Tepung Tapioka Premium', revenue: '100000', cost: '40000' }]);

		const marginTrend = await getMarginTrend('today');
		expect(marginTrend).toHaveLength(7);
		expect(marginTrend.find((d) => d.date === activeDay)?.byProduct['Tepung Tapioka Premium']).toBe(90000);
		expect(marginTrend.find((d) => d.date === inactiveToday)?.total).toBe(0);

		// Also verify getMarginPerProduct handles products without costPrice and active products with 0 sales
		mockSelectResults.push([]);
		mockSelectResults.push([{ name: 'Tepung Tapioka Premium', unit: 'kg', soldQty: '100', revenue: '800000', cost: '0' }]);
		mockSelectResults.push([{ name: 'Tepung Tapioka Premium' }, { name: 'Tepung Tapioka 50 kg' }]);

		const marginSummary = await getMarginPerProduct(new Date(), new Date());
		expect(marginSummary).toHaveLength(2);
		expect(marginSummary[0]).toMatchObject({ name: 'Tepung Tapioka Premium', revenue: 800000, cost: 0, profit: 800000 });
		expect(marginSummary[1]).toMatchObject({ name: 'Tepung Tapioka 50 kg', revenue: 0, cost: 0, profit: 0 });
	});
});

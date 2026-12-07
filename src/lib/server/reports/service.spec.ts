import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSelectResults: Array<Array<Record<string, unknown>>> = [];

function createChain() {
	const idx = mockSelectResults.length;
	// Wait: each db.select() pops the next queued result when awaited
	const resultPromise = Promise.resolve(mockSelectResults.shift() ?? []);
	const chain: any = {
		from: () => chain,
		innerJoin: () => chain,
		leftJoin: () => chain,
		where: () => chain,
		groupBy: () => chain,
		orderBy: () => chain,
		limit: () => chain,
		then: resultPromise.then.bind(resultPromise),
		catch: resultPromise.catch.bind(resultPromise),
		finally: resultPromise.finally.bind(resultPromise)
	};
	void idx;
	return chain;
}

vi.mock('../db', () => ({
	db: {
		select: () => createChain()
	}
}));

import { getStockReport, getProductionReport } from './service';
import { generateReportPDF, pdfToBuffer } from './pdf';

describe('reports/service dataRange Date normalization', () => {
	beforeEach(() => {
		mockSelectResults.length = 0;
	});

	it('getStockReport converts string MIN/MAX aggregate timestamps into Date instances', async () => {
		// 1. activeProducts
		mockSelectResults.push([
			{ id: 'p1', code: 'Item-1', name: 'Tepung Tapioka Premium', unit: 'SAK', minimumStock: 20 }
		]);
		// 2. movements summary
		mockSelectResults.push([{ productId: 'p1', inQty: '3980', outQty: '0' }]);
		// 3. sackStats
		mockSelectResults.push([{ productId: 'p1', saleNumber: 'TMB-20261130-001', sackCount: 40 }]);
		// 4. dateRow (pg returns string for MIN/MAX aggregates!)
		mockSelectResults.push([
			{ minDate: '2026-11-30 10:34:37.043+00', maxDate: '2026-12-01 05:10:00.000+00' }
		]);
		// 5. movementLogs
		mockSelectResults.push([]);

		const report = await getStockReport({});
		expect(report.dataRange).not.toBeNull();
		expect(report.dataRange!.start).toBeInstanceOf(Date);
		expect(report.dataRange!.end).toBeInstanceOf(Date);
		expect(() => report.dataRange!.start.toLocaleDateString('id-ID')).not.toThrow();
		expect(() => report.dataRange!.end.toLocaleDateString('id-ID')).not.toThrow();
	});

	it('getProductionReport converts string MIN/MAX aggregate timestamps into Date instances', async () => {
		// 1. rows
		mockSelectResults.push([]);
		// 2. dateRow (pg returns string for MIN/MAX aggregates!)
		mockSelectResults.push([
			{ minDate: '2026-11-19 00:00:00.000+00', maxDate: '2026-11-30 12:00:00.000+00' }
		]);

		const report = await getProductionReport({});
		expect(report.dataRange).not.toBeNull();
		expect(report.dataRange!.start).toBeInstanceOf(Date);
		expect(report.dataRange!.end).toBeInstanceOf(Date);
		expect(() => report.dataRange!.start.toLocaleDateString('id-ID')).not.toThrow();
	});

	it('generateReportPDF renders single-page stock report cleanly without extra blank page', async () => {
		const doc = generateReportPDF(
			'stock',
			{
				rows: [
					{
						productId: 'p1',
						code: 'Item-20261202-002',
						name: 'Tepung Tapioka 50 kg',
						unit: 'kg',
						opening: 0,
						inQty: 0,
						outQty: 0,
						closing: 0,
						realSackCount: 0,
						minimumStock: 20,
						isLow: true
					}
				],
				movements: [],
				totalRow: { opening: 0, inQty: 0, outQty: 0, closing: 0, totalSacks: 0 },
				pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
				dataRange: null
			},
			'Semua Waktu (01 Des 2026 – 02 Des 2026)'
		);
		const buf = await pdfToBuffer(doc);
		expect(buf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
		const pageMatches = buf.toString('latin1').match(/\/Type\s*\/Page\b/g) || [];
		expect(pageMatches.length).toBe(1);
	});
});

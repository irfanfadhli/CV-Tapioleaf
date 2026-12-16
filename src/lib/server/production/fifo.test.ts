// @ts-ignore - bun:test types provided by Bun runtime
import { describe, expect, it } from 'bun:test';
import {
	allocateCassavaFIFO,
	calculateBatchHpp,
	calculateSoldProductionCost,
	reconcileProductionCosts,
	InsufficientCassavaError,
	type CassavaLot
} from './fifo';

describe('FIFO Cassava Allocation & HPP Calculation', () => {
	it('Kasus 1: Batch normal menghitung biaya bahan, HPP per kg, dan yield', () => {
		const lots: CassavaLot[] = [
			{
				id: 'lot-1',
				sisaKg: 1000,
				hargaPerKg: 1500,
				receiptDate: new Date('2026-12-01'),
				createdAt: new Date('2026-12-01T08:00:00Z')
			}
		];
		const { allocations, totalBiaya } = allocateCassavaFIFO(lots, 1000);
		expect(allocations).toHaveLength(1);
		expect(totalBiaya).toBe(1_500_000);

		const hpp = calculateBatchHpp({
			biayaBahan: totalBiaya,
			hasilTepungKg: 250,
			singkongDiprosesKg: 1000
		});
		expect(hpp.hppPerKg).toBe(6000);
		expect(hpp.hitungStatus).toBe('terhitung');
		expect(hpp.yieldPct).toBe(25);
	});

	it('Kasus 2: Penjualan menghitung biaya produksi terjual = kg_terjual * HPP per kg', () => {
		const res = calculateSoldProductionCost([
			{ jumlahKg: 100, hppPerKgSnapshot: 6000 },
			{ jumlahKg: 50, hppPerKgSnapshot: 6200 }
		]);
		expect(res.jumlahItemBelumLengkap).toBe(0);
		expect(res.biayaProduksiTerjual).toBe(910_000);
		expect(res.totalKgTerjual).toBe(150);
	});

	it('Kasus 3: Stok kurang melempar InsufficientCassavaError', () => {
		const lots: CassavaLot[] = [
			{
				id: 'lot-1',
				sisaKg: 500,
				hargaPerKg: 1500,
				receiptDate: new Date('2026-12-01'),
				createdAt: new Date('2026-12-01T08:00:00Z')
			}
		];
		expect(() => allocateCassavaFIFO(lots, 600)).toThrow(InsufficientCassavaError);
	});

	it('Kasus 4: Hasil tepung 0 kg menghasilkan hpp null dan hitung_status belum_dihitung', () => {
		const hpp = calculateBatchHpp({
			biayaBahan: 1_500_000,
			hasilTepungKg: 0,
			singkongDiprosesKg: 1000
		});
		expect(hpp.hppPerKg).toBeNull();
		expect(hpp.hitungStatus).toBe('belum_dihitung');
	});

	it('Kasus 5: Pesanan tanpa snapshot menandai belum lengkap dan biayaProduksiTerjual null', () => {
		const res = calculateSoldProductionCost([
			{ jumlahKg: 100, hppPerKgSnapshot: 6000 },
			{ jumlahKg: 50, hppPerKgSnapshot: null }
		]);
		expect(res.jumlahItemBelumLengkap).toBe(1);
		expect(res.biayaProduksiTerjual).toBeNull();
	});

	it('Kasus 7: Dua lot berbeda harga mengalokasikan FIFO dan menjumlahkan biaya kedua lot', () => {
		const lots: CassavaLot[] = [
			{
				id: 'lot-B',
				sisaKg: 500,
				hargaPerKg: 1800,
				receiptDate: new Date('2026-12-02'),
				createdAt: new Date('2026-12-02T08:00:00Z')
			},
			{
				id: 'lot-A',
				sisaKg: 400,
				hargaPerKg: 1500,
				receiptDate: new Date('2026-12-01'),
				createdAt: new Date('2026-12-01T08:00:00Z')
			}
		];
		const { allocations, totalBiaya } = allocateCassavaFIFO(lots, 700);
		expect(allocations).toHaveLength(2);
		expect(allocations[0].penerimaanId).toBe('lot-A');
		expect(allocations[0].kg).toBe(400);
		expect(allocations[0].remainingSisaKg).toBe(0);
		expect(allocations[1].penerimaanId).toBe('lot-B');
		expect(allocations[1].kg).toBe(300);
		expect(allocations[1].remainingSisaKg).toBe(200);
		expect(totalBiaya).toBe(400 * 1500 + 300 * 1800);
	});

	it('Kasus 8: Rekonsiliasi biaya bahan batch = biaya terjual + nilai stok akhir', () => {
		const rec = reconcileProductionCosts({
			totalBiayaBahanBatch: 1_500_000,
			totalBiayaProduksiTerjual: 900_000,
			nilaiStokTepungAkhir: 600_000
		});
		expect(rec.isBalanced).toBe(true);
		expect(rec.selisih).toBe(0);
		expect(rec.warning).toBeNull();
	});
});

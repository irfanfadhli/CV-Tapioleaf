export type CassavaLot = {
	id: string;
	sisaKg: number;
	hargaPerKg: number;
	receiptDate: Date;
	createdAt: Date;
};

export type FifoAllocation = {
	penerimaanId: string;
	kg: number;
	hargaPerKg: number;
	biaya: number;
	remainingSisaKg: number;
};

export class InsufficientCassavaError extends Error {
	constructor(needed: number, available: number) {
		super(`Stok singkong tidak mencukupi: dibutuhkan ${needed} kg, tersedia ${available} kg`);
		this.name = 'InsufficientCassavaError';
	}
}

export function allocateCassavaFIFO(lots: CassavaLot[], neededKg: number): {
	allocations: FifoAllocation[];
	totalBiaya: number;
} {
	if (neededKg <= 0) {
		return { allocations: [], totalBiaya: 0 };
	}

	const sorted = [...lots]
		.filter((l) => l.sisaKg > 0)
		.sort((a, b) => {
			const dateDiff = a.receiptDate.getTime() - b.receiptDate.getTime();
			if (dateDiff !== 0) return dateDiff;
			return a.createdAt.getTime() - b.createdAt.getTime();
		});

	const totalAvailable = sorted.reduce((sum, l) => sum + l.sisaKg, 0);
	if (totalAvailable + 1e-6 < neededKg) {
		throw new InsufficientCassavaError(neededKg, totalAvailable);
	}

	let remaining = neededKg;
	const allocations: FifoAllocation[] = [];
	let totalBiaya = 0;

	for (const lot of sorted) {
		if (remaining <= 0) break;
		const take = Math.min(lot.sisaKg, remaining);
		const biaya = Math.round(take * lot.hargaPerKg * 100) / 100;
		const remainingSisaKg = Math.max(0, Math.round((lot.sisaKg - take) * 100) / 100);
		allocations.push({
			penerimaanId: lot.id,
			kg: take,
			hargaPerKg: lot.hargaPerKg,
			biaya,
			remainingSisaKg
		});
		totalBiaya += biaya;
		remaining = Math.round((remaining - take) * 100) / 100;
	}

	return {
		allocations,
		totalBiaya: Math.round(totalBiaya * 100) / 100
	};
}

export function calculateBatchHpp(params: {
	biayaBahan: number;
	biayaTambahan?: number;
	hasilTepungKg: number;
	singkongDiprosesKg: number;
}): {
	hppPerKg: number | null;
	hitungStatus: 'terhitung' | 'belum_dihitung';
	yieldPct: number;
} {
	const biayaTambahan = params.biayaTambahan ?? 0;
	const yieldPct =
		params.singkongDiprosesKg > 0
			? Math.round((params.hasilTepungKg / params.singkongDiprosesKg) * 100 * 100) / 100
			: 0;

	if (params.hasilTepungKg <= 0) {
		return {
			hppPerKg: null,
			hitungStatus: 'belum_dihitung',
			yieldPct
		};
	}

	const totalCost = params.biayaBahan + biayaTambahan;
	const hppPerKg = Math.round((totalCost / params.hasilTepungKg) * 10000) / 10000;

	return {
		hppPerKg,
		hitungStatus: 'terhitung',
		yieldPct
	};
}

export function calculateSoldProductionCost(
	items: Array<{ jumlahKg: number; hppPerKgSnapshot: number | null }>
): {
	biayaProduksiTerjual: number | null;
	jumlahItemBelumLengkap: number;
	totalKgTerjual: number;
} {
	let jumlahItemBelumLengkap = 0;
	let totalCost = 0;
	let totalKgTerjual = 0;

	for (const item of items) {
		totalKgTerjual += item.jumlahKg;
		if (item.hppPerKgSnapshot === null || item.hppPerKgSnapshot === undefined) {
			jumlahItemBelumLengkap += 1;
		} else {
			totalCost += item.jumlahKg * item.hppPerKgSnapshot;
		}
	}

	return {
		biayaProduksiTerjual: jumlahItemBelumLengkap > 0 ? null : Math.round(totalCost * 100) / 100,
		jumlahItemBelumLengkap,
		totalKgTerjual: Math.round(totalKgTerjual * 100) / 100
	};
}

export function reconcileProductionCosts(params: {
	totalBiayaBahanBatch: number;
	totalBiayaProduksiTerjual: number;
	nilaiStokTepungAkhir: number;
}): {
	selisih: number;
	isBalanced: boolean;
	warning: string | null;
} {
	const selisih =
		Math.round(
			(params.totalBiayaBahanBatch -
				(params.totalBiayaProduksiTerjual + params.nilaiStokTepungAkhir)) *
				100
		) / 100;
	const isBalanced = Math.abs(selisih) <= 1;
	return {
		selisih,
		isBalanced,
		warning: isBalanced
			? null
			: `Selisih rekonsiliasi biaya produksi sebesar Rp ${Math.abs(selisih).toLocaleString('id-ID')}`
	};
}

<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Trash2, Plus } from '@lucide/svelte';

	type ProfitDetails = {
		totalRevenue: number;
		totalCost: number;
		grossProfit: number;
		operationalCostTotal: number;
		netProfit: number;
		grossMarginPct: number;
		netMarginPct: number;
		operationalCosts: Array<{
			id: string;
			jenis: string;
			jumlah: number;
			tanggal: string;
			catatan: string | null;
		}>;
		items: Array<{
			name: string;
			soldQty: number;
			unit: string;
			revenue: number;
			cost: number;
			profit: number;
			marginPct: number | null;
		}>;
	};

	let {
		profit,
		marginPerProduct = []
	}: {
		profit: ProfitDetails;
		marginPerProduct?: Array<{ name: string; revenue: number; cost: number; profit: number; margin: number | null }>;
	} = $props();

	const COST_TYPE_LABELS: Record<string, string> = {
		gaji: 'Gaji',
		listrik: 'Listrik',
		transportasi: 'Transportasi',
		bongkar_muat: 'Bongkar Muat',
		perawatan: 'Perawatan',
		lain_lain: 'Lain-lain'
	};

	let activeTab = $state<'produk' | 'operasional'>('produk');
	let jenis = $state('gaji');
	let jumlahInput = $state('');
	let tanggal = $state(new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
	let catatan = $state('');
	let formError = $state<string | null>(null);
	let isSubmitting = $state(false);

	function fmtIDR(val: number): string {
		const abs = Math.abs(Math.round(val));
		const formatted = new Intl.NumberFormat('id-ID').format(abs);
		return val < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
	}

	function fmtPct(val: number): string {
		return `${val.toFixed(1).replace('.', ',')}%`;
	}

	const previewAdd = $derived.by(() => {
		const n = Number(jumlahInput);
		return Number.isFinite(n) && n > 0 ? n : 0;
	});

	const totalPenjualan = $derived(profit.totalRevenue);
	const biayaProduksiTerjual = $derived(profit.totalCost);
	const labaKotor = $derived(totalPenjualan - biayaProduksiTerjual);
	const biayaOperasionalDisplay = $derived(profit.operationalCostTotal + previewAdd);
	const labaBersihDisplay = $derived(labaKotor - biayaOperasionalDisplay);
	const marginKotorPct = $derived(totalPenjualan > 0 ? (labaKotor / totalPenjualan) * 100 : 0);
	const marginBersihPct = $derived(totalPenjualan > 0 ? (labaBersihDisplay / totalPenjualan) * 100 : 0);

	const productRows = $derived(
		(marginPerProduct && marginPerProduct.length > 0
			? marginPerProduct.map((m) => ({
					name: m.name,
					revenue: m.revenue,
					cost: m.cost,
					profit: m.profit ?? m.revenue - m.cost,
					marginPct: m.revenue > 0 ? ((m.profit ?? m.revenue - m.cost) / m.revenue) * 100 : 0
				}))
			: (profit.items || []).map((it) => ({
					name: it.name,
					revenue: it.revenue,
					cost: it.cost,
					profit: it.profit,
					marginPct: it.revenue > 0 ? (it.profit / it.revenue) * 100 : 0
				})))
	);
</script>

<div class="space-y-4">
	<!-- a. Alur nilai rupiah -->
	<div class="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] sm:items-center">
		<div class="rounded-lg border bg-muted/30 p-3">
			<p class="text-[11px] font-medium text-muted-foreground">Total Penjualan</p>
			<p class="mt-0.5 text-sm font-bold">{fmtIDR(totalPenjualan)}</p>
			<p class="mt-0.5 text-[10px] text-muted-foreground">
				Pesanan pelanggan lunas · <a href="/orders" class="text-primary underline">Lihat sumber</a>
			</p>
		</div>
		<div class="hidden text-center text-base font-bold text-muted-foreground sm:block">−</div>

		<div class="rounded-lg border bg-muted/30 p-3">
			<p class="text-[11px] font-medium text-muted-foreground">Biaya Produksi Terjual</p>
			<p class="mt-0.5 text-sm font-bold">{fmtIDR(biayaProduksiTerjual)}</p>
			<p class="mt-0.5 text-[10px] text-muted-foreground">
				Dihitung otomatis dari harga singkong, hasil produksi, dan kg tepung terjual · <a href="/production" class="text-primary underline">Lihat sumber</a>
			</p>
		</div>
		<div class="hidden text-center text-base font-bold text-muted-foreground sm:block">=</div>

		<div class="rounded-lg border bg-muted/30 p-3">
			<p class="text-[11px] font-medium text-muted-foreground">Laba Kotor</p>
			<p class="mt-0.5 text-sm font-bold">{fmtIDR(labaKotor)}</p>
			<p class="mt-0.5 text-[10px] text-muted-foreground">Untung sebelum operasional</p>
		</div>
		<div class="hidden text-center text-base font-bold text-muted-foreground sm:block">−</div>

		<div class="rounded-lg border bg-muted/30 p-3 {previewAdd > 0 ? 'ring-1 ring-amber-400' : ''}">
			<p class="text-[11px] font-medium text-muted-foreground">Biaya Operasional</p>
			<p class="mt-0.5 text-sm font-bold">{fmtIDR(biayaOperasionalDisplay)}</p>
			<p class="mt-0.5 text-[10px] text-muted-foreground">
				{previewAdd > 0 ? 'Termasuk pratinjau input' : 'Gaji, listrik & lainnya'}
			</p>
		</div>
	</div>

	<!-- b. Hasil akhir -->
	<div
		class="rounded-xl border p-4 {labaBersihDisplay < 0
			? 'border-red-200 bg-red-50 text-red-700'
			: 'border-emerald-200 bg-emerald-50 text-emerald-700'}"
	>
		<div class="flex items-center justify-between gap-2">
			<div>
				<p class="text-xs font-medium">Laba Bersih</p>
				<p class="text-[11px] opacity-80">Laba Kotor − Biaya Operasional</p>
			</div>
			<p class="text-xl font-bold">{fmtIDR(labaBersihDisplay)}</p>
		</div>
	</div>

	<!-- c. Margin -->
	<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
		<div class="rounded-lg border bg-muted/20 p-3">
			<div class="flex items-baseline justify-between">
				<p class="text-xs font-medium text-muted-foreground">Margin Kotor (%)</p>
				<p class="text-base font-bold">{fmtPct(marginKotorPct)}</p>
			</div>
			<p class="mt-1 text-[11px] text-muted-foreground">Laba Kotor ÷ Total Penjualan × 100%</p>
		</div>
		<div class="rounded-lg border bg-muted/20 p-3">
			<div class="flex items-baseline justify-between">
				<p class="text-xs font-medium text-muted-foreground">Margin Bersih (%)</p>
				<p class="text-base font-bold {labaBersihDisplay < 0 ? 'text-red-600' : 'text-emerald-700'}">
					{fmtPct(marginBersihPct)}
				</p>
			</div>
			<p class="mt-1 text-[11px] text-muted-foreground">Laba Bersih ÷ Total Penjualan × 100%</p>
		</div>
	</div>

	<!-- Tabs -->
	<div class="border-b">
		<div class="flex gap-2">
			<button
				type="button"
				onclick={() => (activeTab = 'produk')}
				class="border-b-2 px-3 py-2 text-xs font-medium transition-colors {activeTab === 'produk'
					? 'border-primary text-primary'
					: 'border-transparent text-muted-foreground hover:text-foreground'}"
			>
				Rincian Produk
			</button>
			<button
				type="button"
				onclick={() => (activeTab = 'operasional')}
				class="border-b-2 px-3 py-2 text-xs font-medium transition-colors {activeTab === 'operasional'
					? 'border-primary text-primary'
					: 'border-transparent text-muted-foreground hover:text-foreground'}"
			>
				Biaya Operasional ({profit.operationalCosts?.length ?? 0})
			</button>
		</div>
	</div>

	{#if activeTab === 'produk'}
		<div class="overflow-x-auto rounded-lg border">
			<table class="w-full text-xs">
				<thead class="bg-muted/50">
					<tr>
						<th class="px-3 py-2 text-left font-medium text-muted-foreground">Produk</th>
						<th class="px-3 py-2 text-right font-medium text-muted-foreground">Penjualan</th>
						<th class="px-3 py-2 text-right font-medium text-muted-foreground">Biaya Produksi</th>
						<th class="px-3 py-2 text-right font-medium text-muted-foreground">Laba Kotor</th>
						<th class="px-3 py-2 text-right font-medium text-muted-foreground">Margin Kotor (%)</th>
					</tr>
				</thead>
				<tbody class="divide-y">
					{#each productRows as row}
						<tr>
							<td class="px-3 py-2 font-medium">{row.name}</td>
							<td class="px-3 py-2 text-right">{fmtIDR(row.revenue)}</td>
							<td class="px-3 py-2 text-right text-muted-foreground">{fmtIDR(row.cost)}</td>
							<td class="px-3 py-2 text-right font-semibold">{fmtIDR(row.profit)}</td>
							<td class="px-3 py-2 text-right">{fmtPct(row.marginPct)}</td>
						</tr>
					{:else}
						<tr>
							<td colspan="5" class="px-3 py-6 text-center text-muted-foreground">
								Belum ada rincian penjualan pada periode ini
							</td>
						</tr>
					{/each}
				</tbody>
				<tfoot class="border-t bg-muted/40 font-semibold">
					<tr>
						<td class="px-3 py-2">Total</td>
						<td class="px-3 py-2 text-right">{fmtIDR(totalPenjualan)}</td>
						<td class="px-3 py-2 text-right">{fmtIDR(biayaProduksiTerjual)}</td>
						<td class="px-3 py-2 text-right">{fmtIDR(labaKotor)}</td>
						<td class="px-3 py-2 text-right">{fmtPct(marginKotorPct)}</td>
					</tr>
				</tfoot>
			</table>
		</div>
	{:else}
		<div class="space-y-4">
			<!-- Form Biaya Operasional -->
			<form
				method="POST"
				action="?/addOperationalCost"
				use:enhance={() => {
					formError = null;
					isSubmitting = true;
					return async ({ result }) => {
						isSubmitting = false;
						if (result.type === 'failure') {
							formError = (result.data as { error?: string })?.error || 'Gagal menyimpan biaya operasional';
						} else if (result.type === 'success') {
							jumlahInput = '';
							catatan = '';
							await invalidateAll();
						}
					};
				}}
				class="space-y-3 rounded-lg border bg-muted/20 p-3"
			>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
					<div>
						<label for="op-jenis" class="mb-1 block text-[11px] font-medium text-muted-foreground">
							Jenis biaya
						</label>
						<select
							id="op-jenis"
							name="jenis"
							bind:value={jenis}
							class="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
						>
							<option value="gaji">Gaji</option>
							<option value="listrik">Listrik</option>
							<option value="transportasi">Transportasi</option>
							<option value="bongkar_muat">Bongkar Muat</option>
							<option value="perawatan">Perawatan</option>
							<option value="lain_lain">Lain-lain</option>
						</select>
					</div>

					<div>
						<label for="op-jumlah" class="mb-1 block text-[11px] font-medium text-muted-foreground">
							Jumlah (Rp)
						</label>
						<input
							id="op-jumlah"
							name="jumlah"
							type="number"
							min="1"
							step="any"
							required
							placeholder="0"
							bind:value={jumlahInput}
							class="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
						/>
					</div>

					<div>
						<label for="op-tanggal" class="mb-1 block text-[11px] font-medium text-muted-foreground">
							Tanggal
						</label>
						<input
							id="op-tanggal"
							name="tanggal"
							type="date"
							required
							bind:value={tanggal}
							class="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
						/>
					</div>

					<div>
						<label for="op-catatan" class="mb-1 block text-[11px] font-medium text-muted-foreground">
							Catatan
						</label>
						<input
							id="op-catatan"
							name="catatan"
							type="text"
							maxlength="255"
							placeholder="Opsional (maks. 255 karakter)"
							bind:value={catatan}
							class="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
						/>
					</div>
				</div>

				<div class="flex items-center justify-end gap-3">
					{#if formError}
						<p class="text-xs font-medium text-red-600">{formError}</p>
					{/if}
					<button
						type="submit"
						disabled={isSubmitting}
						class="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
					>
						<Plus class="h-3.5 w-3.5" />
						{isSubmitting ? 'Menyimpan...' : '+ Tambah Biaya'}
					</button>
				</div>
			</form>

			<!-- Daftar Biaya Operasional -->
			<div class="overflow-x-auto rounded-lg border">
				<table class="w-full text-xs">
					<thead class="bg-muted/50">
						<tr>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Tanggal</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Jenis</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Catatan</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Jumlah</th>
							<th class="px-3 py-2 text-center font-medium text-muted-foreground">Aksi</th>
						</tr>
					</thead>
					<tbody class="divide-y">
						{#each profit.operationalCosts || [] as item (item.id)}
							<tr>
								<td class="px-3 py-2 whitespace-nowrap">{item.tanggal}</td>
								<td class="px-3 py-2 font-medium">{COST_TYPE_LABELS[item.jenis] ?? item.jenis}</td>
								<td class="px-3 py-2 text-muted-foreground">{item.catatan || '-'}</td>
								<td class="px-3 py-2 text-right font-semibold">{fmtIDR(item.jumlah)}</td>
								<td class="px-3 py-2 text-center">
									<form
										method="POST"
										action="?/deleteOperationalCost"
										use:enhance={() => {
											return async ({ result }) => {
												if (result.type === 'success') {
													await invalidateAll();
												}
											};
										}}
									>
										<input type="hidden" name="id" value={item.id} />
										<button
											type="submit"
											class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-red-600 hover:bg-red-50"
											title="Hapus biaya"
										>
											<Trash2 class="h-3.5 w-3.5" />
											Hapus
										</button>
									</form>
								</td>
							</tr>
						{:else}
							<tr>
								<td colspan="5" class="px-3 py-6 text-center text-muted-foreground">
									Belum ada biaya operasional pada periode ini
								</td>
							</tr>
						{/each}
					</tbody>
					<tfoot class="border-t bg-muted/40 font-semibold">
						<tr>
							<td colspan="3" class="px-3 py-2">Total Biaya Operasional</td>
							<td class="px-3 py-2 text-right">{fmtIDR(profit.operationalCostTotal)}</td>
							<td></td>
						</tr>
					</tfoot>
				</table>
			</div>
		</div>
	{/if}
</div>

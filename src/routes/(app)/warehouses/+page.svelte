<script lang="ts">
	import { page } from '$app/stores';
	import { goto, afterNavigate, invalidateAll } from '$app/navigation';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '$lib/components/ui/dialog';
	import { Search, Plus, Loader2, AlertTriangle, History, ArrowUp, ArrowDown, ArrowUpDown, Pencil, Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { enhance } from '$app/forms';
	import { onMount } from 'svelte';
let { data } = $props();

let searchQuery = $state($page.url.searchParams.get('search') || '');
	let statusFilter = $state($page.url.searchParams.get('status') || 'all');
	let searchRef: HTMLInputElement | undefined;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	afterNavigate(() => { searchRef?.focus(); });

	let showModal = $state(false);
	let modalType = $state<'in' | 'out'>('in');
	let productId = $state('');
	let quantityChange = $state('');
	let movementDate = $state(new Date().toISOString().slice(0, 10));
	let note = $state('');
	let reason = $state('');
	let outCategory = $state<'Rusak' | 'Sampel' | 'Koreksi'>('Rusak');
	let isCorrection = $state(false);

	const selectedProduct = $derived(data.products.find((p: any) => p.id === productId));
	const isFlourProduct = $derived(
		selectedProduct &&
		((selectedProduct.name || '').toLowerCase().includes('tepung') ||
		 (selectedProduct.name || '').toLowerCase().includes('tapioka'))
	);

	function openModal(type: 'in' | 'out') {
		modalType = type;
		productId = '';
		quantityChange = '';
		movementDate = new Date().toISOString().slice(0, 10);
		note = '';
		reason = '';
		outCategory = 'Rusak';
		isCorrection = false;
		showModal = true;
	}

	let submitting = $state(false);
	let deleteTargetId = $state<string | null>(null);

	function handleSearch() {
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			const url = new URL($page.url);
			if (searchQuery) url.searchParams.set('search', searchQuery);
			else url.searchParams.delete('search');
			url.searchParams.set('page', '1');
			goto(url.toString(), { replaceState: true });
		}, 300);
	}

	function toggleSort(column: string) {
		const url = new URL($page.url);
		const newOrder = data.sort === column && data.order === 'asc' ? 'desc' : 'asc';
		url.searchParams.set('sort', column);
		url.searchParams.set('order', newOrder);
		url.searchParams.set('page', '1');
		goto(url.toString(), { replaceState: true });
	}

</script>

<svelte:head>
	<title>Gudang & Stok — CV TapioLeaf</title>
</svelte:head>

<div class="space-y-6">
	<!-- Stock Summary -->
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="rounded-xl border bg-primary/5 p-4 shadow-sm">
			<p class="text-xs font-medium text-primary">Total Stok Tepung Tapioka</p>
			<p class="text-2xl font-bold text-primary">{Math.max(0, data.totalTapiocaStockKg ?? 0).toLocaleString('id-ID')} kg</p>
			<p class="text-xs text-primary">Total akumulasi berat bersih penimbangan tepung</p>
		</div>
		<div class="rounded-xl border bg-info/10 p-4 shadow-sm">
			<p class="text-xs font-medium text-info">Stok Produk Jadi</p>
			<p class="text-2xl font-bold text-info">{data.items.length} SKU</p>
			<p class="text-xs text-info">{data.items.filter((i: any) => i.stockStatus === 'CRITICAL').length} kritis</p>
		</div>
	</div>

	<div class="flex flex-wrap items-center justify-between gap-2">
		<h1 class="text-xl font-bold md:text-2xl">Manajemen Stok Gudang</h1>
		<div class="flex gap-2">
			<Button onclick={() => openModal('in')} size="sm" class="md:default"><Plus size={16} class="mr-1" /> Stok Masuk</Button>
			<Button variant="outline" onclick={() => openModal('out')} size="sm" class="md:default">Stok Keluar</Button>
		</div>
	</div>

	<div class="flex flex-wrap gap-2 md:gap-4">
		<div class="relative flex-1">
			<Search size={16} class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
			<input type="text" bind:this={searchRef} placeholder="Cari produk..." class="w-full rounded-lg border bg-background py-2 pl-10 pr-4 text-sm outline-none focus:ring-2 focus:ring-ring" bind:value={searchQuery} oninput={handleSearch} />
		</div>
		<select class="rounded-lg border bg-background px-3 py-2 text-sm" bind:value={statusFilter}
			onchange={(e) => { const url=new URL($page.url); const v=(e.target as HTMLSelectElement).value; if(v && v!=='all') url.searchParams.set('status', v); else url.searchParams.delete('status'); goto(url.toString(), { replaceState: true }); }}>
			<option value="all">Semua</option>
			<option value="critical">Stok Kritis</option>
		</select>
		<a href="/warehouses/history"><Button variant="outline"><History size={16} class="mr-1" /> Riwayat</Button></a>
	</div>

	<div class="rounded-lg border">
		<div class="overflow-x-auto">
			<table class="w-full text-sm">
				<thead class="bg-muted/50">
					<tr>
					<th class="hidden sm:table-cell px-4 py-3 text-left font-medium text-muted-foreground">
						<button onclick={() => toggleSort('code')} class="inline-flex items-center gap-1 hover:text-foreground">
							Kode
							{#if data.sort === 'code' && data.order === 'asc'}<ArrowUp size={14} />{:else if data.sort === 'code' && data.order === 'desc'}<ArrowDown size={14} />{:else}<ArrowUpDown size={14} />{/if}
						</button>
					</th>
					<th class="px-4 py-3 text-left font-medium text-muted-foreground">
						<button onclick={() => toggleSort('name')} class="inline-flex items-center gap-1 hover:text-foreground">
							Produk
							{#if data.sort === 'name' && data.order === 'asc'}<ArrowUp size={14} />{:else if data.sort === 'name' && data.order === 'desc'}<ArrowDown size={14} />{:else}<ArrowUpDown size={14} />{/if}
						</button>
					</th>
					<th class="px-4 py-3 text-right font-medium text-muted-foreground">Stok (kg)</th>
					<th class="hidden lg:table-cell px-4 py-3 text-right font-medium text-muted-foreground">Harga</th>
					<th class="hidden md:table-cell px-4 py-3 text-right font-medium text-muted-foreground">Min</th>
					<th class="px-4 py-3 text-center font-medium text-muted-foreground">Status</th>
					<th class="px-4 py-3 text-center font-medium text-muted-foreground">Aksi</th>
					</tr>
				</thead>
				<tbody>
					{#each data.items as item}
						<tr class="border-t transition-colors hover:bg-muted/30 {item.stockStatus === 'CRITICAL' ? 'bg-destructive/10' : ''}">
							<td class="hidden sm:table-cell px-4 py-3 font-mono text-xs">{item.code}</td>
							<td class="px-4 py-3 font-medium">{item.name}</td>
							<td class="px-4 py-3 text-right font-medium" class:text-destructive={item.stockStatus === 'CRITICAL'}>
								<div class="flex flex-col items-end">
									<span>{Number(item.currentStock || 0).toLocaleString('id-ID')} kg</span>
									{#if item.realSackCount > 0}
										<span class="text-[11px] text-muted-foreground font-medium">
											{item.realSackCount.toLocaleString('id-ID')} karung
										</span>
									{:else if (item.unit === 'SAK' || (item.name || '').toLowerCase().includes('tepung')) && Number(item.currentStock || 0) > 0}
										<!-- Jika ada stok kg tetapi tidak tercatat penimbangan karung detail, estimasi karung rata-rata ~100kg -->
										<span class="text-[11px] text-muted-foreground font-normal">
											≈ {Math.round(Number(item.currentStock || 0) / 100)} karung
										</span>
									{/if}
								</div>
							</td>
							<td class="hidden lg:table-cell px-4 py-3 text-right font-medium">Rp {Number(item.price).toLocaleString('id-ID')}</td>
							<td class="hidden md:table-cell px-4 py-3 text-right text-muted-foreground">{item.minimumStock}</td>
							<td class="px-4 py-3 text-center">
								{#if item.stockStatus === 'CRITICAL'}
									<span class="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"><AlertTriangle size={12} /> Kritis</span>
								{:else}
									<span class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Normal</span>
								{/if}
							</td>
							<td class="px-4 py-3">
								<div class="flex items-center justify-center gap-1">
									<Button variant="ghost" size="sm" type="button" onclick={() => deleteTargetId = item.id} class="text-destructive hover:text-destructive" aria-label="Hapus"><Trash2 size={14} /></Button>
								</div>
							</td>
						</tr>
					{:else}
						<tr><td colspan="6" class="px-4 py-8 text-center text-sm text-muted-foreground">Belum ada produk</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
	</div>

	{#if data.pagination.totalPages > 1}
		<div class="flex items-center justify-center gap-2">
			{#each Array(data.pagination.totalPages) as _, i}
				<a href="?page={i + 1}" class="inline-flex h-8 w-8 items-center justify-center rounded-md text-sm" class:bg-primary={data.pagination.page === i + 1} class:text-primary-foreground={data.pagination.page === i + 1}>{i + 1}</a>
			{/each}
		</div>
	{/if}
</div>

<Dialog open={showModal} onOpenChange={(o) => { if (!o) showModal = false; }}>
	<DialogContent class="!p-0 sm:!p-6 w-full max-w-[calc(100%-2rem)] sm:max-w-lg overflow-hidden">
		<div class="flex max-h-[90dvh] overflow-hidden flex-col">
			<DialogHeader class="px-4 pt-4 pb-0 sm:px-0 sm:pt-0">
				<DialogTitle>
					{modalType === 'in' ? 'Stok Masuk' : 'Stok Keluar'}
				</DialogTitle>
				<DialogDescription>Catat pergerakan stok</DialogDescription>
			</DialogHeader>
			<form method="post" action="?/create" use:enhance={() => {
			return async ({ result, update }) => {
				update();
				if (result.type === 'success') {
					toast.success('Pergerakan stok berhasil dicatat');
					showModal = false;
				} else if (result.type === 'failure') {
					const msg = (result.data as Record<string, unknown>)?.message as string | undefined;
					if (msg) toast.error(msg);
				}
			};
		}} class="flex min-h-0 flex-1 flex-col">
				<input
					type="hidden"
					name="movementType"
					value={modalType === 'in'
						? (isFlourProduct && isCorrection ? 'ADJUSTMENT' : 'MANUAL_IN')
						: (isFlourProduct && outCategory === 'Koreksi' ? 'ADJUSTMENT' : 'MANUAL_OUT')}
				/>
				<div class="flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-0">
					<div class="grid gap-2">
						<label for="productId" class="text-sm font-medium">Produk *</label>
						<select id="productId" name="productId" bind:value={productId} class="h-9 rounded-md border border-input bg-transparent px-2.5 py-1 text-base" required>
							<option value="">Pilih produk</option>
							{#each data.products as p}
								<option value={p.id}>{p.code} — {p.name}</option>
							{/each}
						</select>
					</div>

					<!-- Aturan Khusus Tepung Tapioka (Alur 2) -->
					{#if isFlourProduct}
						{#if modalType === 'in'}
							<div class="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-2 text-xs">
								<p class="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
									<AlertTriangle size={15} /> Alur Masuk Stok Tepung Tapioka
								</p>
								<p class="text-muted-foreground leading-relaxed">
									Tepung hasil olahan pabrik <strong>masuk otomatis ke gudang saat penimbangan karung selesai</strong> di modul <em>Penimbangan Tepung</em>.
								</p>
								<label class="flex items-center gap-2 pt-1 cursor-pointer font-medium text-foreground">
									<input type="checkbox" bind:checked={isCorrection} class="rounded text-primary focus:ring-primary h-4 w-4" />
									<span>Centang jika ini adalah <strong>Koreksi / Penyesuaian Selisih Fisik</strong></span>
								</label>
							</div>

							{#if !isCorrection}
								<div class="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive">
									Input manual biasa dinonaktifkan untuk tepung tapioka guna mencegah dobel hitung. Silakan catat di <strong>Penimbangan Tepung</strong> atau centang opsi koreksi di atas.
								</div>
							{/if}
						{:else}
							<!-- Modal Out untuk Tepung -->
							<div class="grid gap-2">
								<label for="outCategory" class="text-sm font-medium">Kategori Pengeluaran Tepung *</label>
								<select id="outCategory" name="outCategory" bind:value={outCategory} class="h-9 rounded-md border border-input bg-transparent px-2.5 py-1 text-sm font-medium">
									<option value="Rusak">Karung Rusak / Bocor</option>
									<option value="Sampel">Sampel Uji Laboratorium / Mitra</option>
									<option value="Koreksi">Koreksi / Selisih Timbangan Fisik</option>
								</select>
								<p class="text-[11px] text-muted-foreground">
									*Catatan: Pengeluaran untuk penjualan dicatat otomatis melalui modul Pesanan Pelanggan / Penjualan.
								</p>
							</div>
						{/if}
					{/if}

					<div class="grid gap-2">
						<label for="quantityChange" class="text-sm font-medium">Jumlah (kg) *</label>
						<Input
							id="quantityChange"
							name="quantityChange"
							type="number"
							step="0.01"
							required
							disabled={isFlourProduct && modalType === 'in' && !isCorrection}
							placeholder="Contoh: 100"
							class="text-[16px]"
							inputmode="decimal"
						/>
					</div>

					<!-- Alasan wajib jika Koreksi / Adjustment -->
					{#if isCorrection || (isFlourProduct && (modalType === 'out' || outCategory === 'Koreksi'))}
						<div class="grid gap-2">
							<label for="reason" class="text-sm font-medium">Alasan Penyesuaian / Koreksi (Wajib min. 10 karakter) *</label>
							<Input
								id="reason"
								name="reason"
								bind:value={reason}
								required={isCorrection || (isFlourProduct && modalType === 'in')}
								placeholder="Contoh: Penyesuaian selisih audit opname fisik karung..."
								class="text-[16px]"
							/>
						</div>
					{/if}

					<div class="grid gap-2">
						<label for="movementDate" class="text-sm font-medium">Tanggal</label>
						<Input id="movementDate" name="movementDate" type="date" bind:value={movementDate} class="text-[16px]" />
					</div>
					<div class="grid gap-2">
						<label for="note" class="text-sm font-medium">Keterangan Tambahan</label>
						<textarea id="note" name="note" class="h-11 rounded-lg border bg-background px-3 py-2.5 text-[16px]" rows="2"></textarea>
					</div>
				</div>
				<div class="sticky bottom-0 flex justify-end gap-3 border-t bg-popover px-4 py-4 sm:px-0 sm:pb-0 sm:pt-4">
					<Button type="button" variant="outline" onclick={() => showModal = false}>Batal</Button>
					<Button
						type="submit"
						disabled={isFlourProduct && modalType === 'in' && !isCorrection}
					>
						Simpan
					</Button>
				</div>
			</form>
		</div>
	</DialogContent>
</Dialog>

<Dialog open={deleteTargetId !== null} onOpenChange={(o) => { if (!o) deleteTargetId = null; }}>
	<DialogContent class="sm:max-w-sm">
		<DialogHeader>
			<DialogTitle>Kosongkan Stok Gudang?</DialogTitle>
			<DialogDescription>Stok produk ini di gudang akan direset menjadi 0. Data master produk di Manajemen Produk tetap aman dan tidak akan terhapus.</DialogDescription>
		</DialogHeader>
		<DialogFooter class="gap-2">
			<Button variant="outline" onclick={() => deleteTargetId = null}>Batal</Button>
			<form method="post" action="?/deleteStock" use:enhance={() => {
				return async ({ result, update }) => {
					update();
					if (result.type === 'success') { deleteTargetId = null; toast.success('Stok gudang berhasil dikosongkan'); await invalidateAll(); }
					else if (result.type === 'failure') { const msg = (result.data as any)?.message; if (msg) toast.error(msg); }
				};
			}}>
				<input type="hidden" name="productId" value={deleteTargetId ?? ''} />
				<Button variant="destructive" type="submit">Kosongkan Stok</Button>
			</form>
		</DialogFooter>
	</DialogContent>
</Dialog>

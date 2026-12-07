<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { FileDown, Users, ShoppingCart, Factory, Package, TrendingUp } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '$lib/components/ui/dialog';
	import KPICard from '$lib/components/dashboard/KPICard.svelte';
	import SalesAreaChart from '$lib/components/dashboard/SalesAreaChart.svelte';
	import ProductionAreaChart from '$lib/components/dashboard/ProductionAreaChart.svelte';
	import MarginPieChart from '$lib/components/dashboard/MarginPieChart.svelte';
	import RecentTransactions from '$lib/components/dashboard/RecentTransactions.svelte';
	import StockAlertBanner from '$lib/components/dashboard/StockAlertBanner.svelte';
	import PeriodFilter from '$lib/components/dashboard/PeriodFilter.svelte';
	import SkeletonWidget from '$lib/components/dashboard/SkeletonWidget.svelte';

	let { data } = $props();

	let dashboardData = $state(data.data);
	let currentPeriod = $state(data.period);

	$effect(() => {
		dashboardData = data.data;
		currentPeriod = data.period;
	});
	let loading = $state(false);
	let activeDetail = $state<'users' | 'sales' | 'production' | 'stock' | 'profit' | null>(null);

	function fmtDateID(d: string | Date | null | undefined): string {
		if (!d) return '-';
		return new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
	}

	function fmtIDR(v: number): string {
		return 'Rp ' + Number(v || 0).toLocaleString('id-ID');
	}

	const compareLabels: Record<string, string> = { today: 'vs kemarin', week: 'vs pekan lalu', month: 'vs bulan lalu' };
	let compareLabel = $derived(compareLabels[currentPeriod] || '');

	function formatKg(kg: number): string {
		if (kg >= 1000) return `${(kg / 1000).toFixed(1)} ton`;
		return `${kg.toLocaleString('id-ID')} kg`;
	}

	async function changePeriod(period: string) {
		if (period === currentPeriod) return;
		loading = true;
		try {
			const url = new URL($page.url);
			url.searchParams.set('period', period);
			goto(url.toString(), { replaceState: true });
			const res = await fetch(`/api/dashboard?period=${period}`);
			if (res.ok) {
				dashboardData = await res.json();
				currentPeriod = period;
			}
		} catch {
			// keep existing data
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>Dashboard — CV TapioLeaf</title>
</svelte:head>

<div class="space-y-6">
	<!-- Hero Welcome Header with Glass Accent -->
	<div class="relative overflow-hidden rounded-2xl border border-primary/15 bg-gradient-to-r from-primary/10 via-primary/5 to-transparent p-6 shadow-xs">
		<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
			<div class="space-y-1">
				<div class="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
					<span>✨ Ringkasan Operasional & Bisnis</span>
				</div>
				<h1 class="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">CV TapioLeaf</h1>
				<p class="text-xs text-muted-foreground sm:text-sm">
					Selamat datang kembali, <strong class="text-foreground">{data.user?.name}</strong>. Pantau metrik usaha Anda secara real-time.
				</p>
			</div>
			<div class="flex items-center gap-2.5 flex-wrap">
				<a href={`/api/dashboard/report?period=${currentPeriod}`} target="_blank">
					<Button variant="outline" size="sm" class="gap-1.5 rounded-xl border-border/80 bg-background/80 shadow-2xs hover:bg-background">
						<FileDown size={14} /> Unduh PDF
					</Button>
				</a>
				<PeriodFilter active={currentPeriod} onChange={changePeriod} />
			</div>
		</div>
	</div>

	<StockAlertBanner products={dashboardData.stockAlerts} />

	<!-- KPI Cards Grid -->
	<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
		<KPICard
			title="Total User"
			value={dashboardData.totalUsers.toString()}
			subtitle="Pengguna terdaftar"
			icon={Users}
			accentColor="purple"
			loading={loading}
			onclick={() => (activeDetail = 'users')}
		/>
		<KPICard
			title="Penjualan"
			value={'Rp ' + dashboardData.sales.total.toLocaleString('id-ID')}
			subtitle={`${dashboardData.sales.count} transaksi berhasil`}
			change={dashboardData.sales.change}
			icon={ShoppingCart}
			accentColor="emerald"
			loading={loading}
			{compareLabel}
			onclick={() => (activeDetail = 'sales')}
		/>
		<KPICard
			title="Produksi"
			value={formatKg(dashboardData.production.totalKg)}
			subtitle={`${dashboardData.production.count} batch selesai`}
			icon={Factory}
			accentColor="amber"
			loading={loading}
			{compareLabel}
			onclick={() => (activeDetail = 'production')}
		/>
		<KPICard
			title="Sisa Stok"
			value={dashboardData.stock.totalSKU + ' SKU'}
			subtitle={dashboardData.stock.criticalCount > 0
				? `${dashboardData.stock.criticalCount} produk kritis`
				: 'Semua stok normal'}
			alert={dashboardData.stock.criticalCount > 0}
			icon={Package}
			accentColor="blue"
			loading={loading}
			{compareLabel}
			onclick={() => (activeDetail = 'stock')}
		/>
		<KPICard
			title="Laba Bersih"
			value={'Rp ' + dashboardData.revenue.total.toLocaleString('id-ID')}
			subtitle={dashboardData.revenue.margin !== null
				? `Margin laba ${dashboardData.revenue.margin}%`
				: 'Rincian laba & HPP'}
			change={dashboardData.revenue.change}
			icon={TrendingUp}
			accentColor="primary"
			loading={loading}
			{compareLabel}
			onclick={() => (activeDetail = 'profit')}
		/>
	</div>

	<!-- Charts Row 1: Area Charts -->
	<div class="grid gap-4 md:grid-cols-2">
		{#if loading}
			<SkeletonWidget height="h-64" />
			<SkeletonWidget height="h-64" />
		{:else}
			<SalesAreaChart data={dashboardData.salesTrend} />
			<ProductionAreaChart data={dashboardData.productionTrend} />
		{/if}
	</div>

	<!-- Bottom Row: Recent Transactions & Margin Pie Chart -->
	<div class="grid gap-4 lg:grid-cols-2">
		{#if loading}
			<SkeletonWidget height="h-64" />
			<SkeletonWidget height="h-64" />
		{:else}
			<RecentTransactions transactions={dashboardData.recentTransactions} />
			<MarginPieChart data={dashboardData.marginPerProduct} trendData={dashboardData.marginTrend} />
		{/if}
	</div>
</div>

<!-- Modal Detail Kartu KPI -->
<Dialog
	open={activeDetail !== null}
	onOpenChange={(open) => {
		if (!open) activeDetail = null;
	}}
>
	<DialogContent class="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
		<DialogHeader>
			<DialogTitle>
				{#if activeDetail === 'users'}Detail Total User
				{:else if activeDetail === 'sales'}Detail Penjualan
				{:else if activeDetail === 'production'}Detail Produksi
				{:else if activeDetail === 'stock'}Detail Sisa Stok
				{:else if activeDetail === 'profit'}Detail Laba Bersih & HPP
				{/if}
			</DialogTitle>
			<DialogDescription>
				Ringkasan data periode {currentPeriod === 'today' ? 'Hari Ini' : currentPeriod === 'week' ? 'Minggu Ini' : 'Bulan Ini'}
			</DialogDescription>
		</DialogHeader>

		{#if activeDetail === 'users'}
			<div class="overflow-x-auto rounded-lg border">
				<table class="w-full text-xs">
					<thead class="bg-muted/50">
						<tr>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Nama</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Email</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Role</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Terdaftar</th>
						</tr>
					</thead>
					<tbody class="divide-y">
						{#each dashboardData.details?.users || [] as u}
							<tr>
								<td class="px-3 py-2 font-medium">{u.name}</td>
								<td class="px-3 py-2 text-muted-foreground">{u.email}</td>
								<td class="px-3 py-2 capitalize">{u.role.replaceAll('_', ' ')}</td>
								<td class="px-3 py-2 text-right text-muted-foreground">{fmtDateID(u.createdAt)}</td>
							</tr>
						{:else}
							<tr><td colspan="4" class="px-3 py-6 text-center text-muted-foreground">Tidak ada data user</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if activeDetail === 'sales'}
			<div class="overflow-x-auto rounded-lg border">
				<table class="w-full text-xs">
					<thead class="bg-muted/50">
						<tr>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">No. Nota</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Pembeli</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Tipe</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Nominal</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Tanggal</th>
						</tr>
					</thead>
					<tbody class="divide-y">
						{#each dashboardData.details?.sales || [] as s}
							<tr>
								<td class="px-3 py-2 font-mono">{s.invoice}</td>
								<td class="px-3 py-2 font-medium">{s.customerName}</td>
								<td class="px-3 py-2">{s.type}</td>
								<td class="px-3 py-2 text-right font-semibold">{fmtIDR(s.amount)}</td>
								<td class="px-3 py-2 text-right text-muted-foreground">{fmtDateID(s.date)}</td>
							</tr>
						{:else}
							<tr><td colspan="5" class="px-3 py-6 text-center text-muted-foreground">Belum ada transaksi penjualan pada periode ini</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if activeDetail === 'production'}
			<div class="overflow-x-auto rounded-lg border">
				<table class="w-full text-xs">
					<thead class="bg-muted/50">
						<tr>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Tanggal</th>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Produk</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Singkong (kg)</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Hasil (kg)</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Rendemen</th>
						</tr>
					</thead>
					<tbody class="divide-y">
						{#each dashboardData.details?.productions || [] as p}
							<tr>
								<td class="px-3 py-2 text-muted-foreground">{fmtDateID(p.date)}</td>
								<td class="px-3 py-2 font-medium">{p.productName}</td>
								<td class="px-3 py-2 text-right">{p.cassavaUsedKg.toLocaleString('id-ID')} kg</td>
								<td class="px-3 py-2 text-right font-semibold">{p.quantityKg.toLocaleString('id-ID')} kg</td>
								<td class="px-3 py-2 text-right">{p.yieldPct}%</td>
							</tr>
						{:else}
							<tr><td colspan="5" class="px-3 py-6 text-center text-muted-foreground">Belum ada produksi terkonfirmasi pada periode ini</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if activeDetail === 'stock'}
			<div class="overflow-x-auto rounded-lg border">
				<table class="w-full text-xs">
					<thead class="bg-muted/50">
						<tr>
							<th class="px-3 py-2 text-left font-medium text-muted-foreground">Produk</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Stok Sekarang</th>
							<th class="px-3 py-2 text-right font-medium text-muted-foreground">Minimum</th>
							<th class="px-3 py-2 text-center font-medium text-muted-foreground">Status</th>
						</tr>
					</thead>
					<tbody class="divide-y">
						{#each dashboardData.details?.stocks || [] as st}
							<tr>
								<td class="px-3 py-2">
									<p class="font-medium">{st.name}</p>
									<p class="text-[11px] text-muted-foreground">{st.code}</p>
								</td>
								<td class="px-3 py-2 text-right font-semibold">{st.currentStock.toLocaleString('id-ID')} kg</td>
								<td class="px-3 py-2 text-right text-muted-foreground">{st.minimumStock.toLocaleString('id-ID')} kg</td>
								<td class="px-3 py-2 text-center">
									<span class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium {st.status === 'Kritis' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}">
										{st.status === 'Kritis' ? 'Di bawah minimum' : 'Aman'}
									</span>
								</td>
							</tr>
						{:else}
							<tr><td colspan="4" class="px-3 py-6 text-center text-muted-foreground">Belum ada produk aktif</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if activeDetail === 'profit'}
			<div class="space-y-3">
				<div class="grid grid-cols-3 gap-2 text-xs">
					<div class="rounded-lg border bg-muted/30 p-2.5">
						<p class="text-muted-foreground">Total Penjualan</p>
						<p class="mt-0.5 font-bold">{fmtIDR(dashboardData.sales.total)}</p>
					</div>
					<div class="rounded-lg border bg-muted/30 p-2.5">
						<p class="text-muted-foreground">Total HPP</p>
						<p class="mt-0.5 font-bold">{fmtIDR(Math.max(0, dashboardData.sales.total - dashboardData.revenue.total))}</p>
					</div>
					<div class="rounded-lg border bg-primary/10 p-2.5">
						<p class="text-primary">Laba Bersih</p>
						<p class="mt-0.5 font-bold text-primary">{fmtIDR(dashboardData.revenue.total)}</p>
					</div>
				</div>
				<div class="overflow-x-auto rounded-lg border">
					<table class="w-full text-xs">
						<thead class="bg-muted/50">
							<tr>
								<th class="px-3 py-2 text-left font-medium text-muted-foreground">Produk</th>
								<th class="px-3 py-2 text-right font-medium text-muted-foreground">Penjualan</th>
								<th class="px-3 py-2 text-right font-medium text-muted-foreground">HPP</th>
								<th class="px-3 py-2 text-right font-medium text-muted-foreground">Margin</th>
							</tr>
						</thead>
						<tbody class="divide-y">
							{#each dashboardData.marginPerProduct || [] as m}
								{@const profit = m.profit ?? (m.revenue - m.cost)}
								<tr>
									<td class="px-3 py-2 font-medium">{m.name}</td>
									<td class="px-3 py-2 text-right">{fmtIDR(m.revenue)}</td>
									<td class="px-3 py-2 text-right text-muted-foreground">{fmtIDR(m.cost)}</td>
									<td class="px-3 py-2 text-right font-semibold">{fmtIDR(profit)} {m.revenue > 0 && m.margin !== null ? `(${m.margin}%)` : ''}</td>
								</tr>
							{:else}
								<tr><td colspan="4" class="px-3 py-6 text-center text-muted-foreground">Belum ada rincian laba pada periode ini</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		{/if}
	</DialogContent>
</Dialog>

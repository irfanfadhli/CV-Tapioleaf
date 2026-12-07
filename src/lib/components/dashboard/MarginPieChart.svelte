<script lang="ts">
	import type { ChartConfig } from '$lib/components/ui/chart';
	import ShadcnAreaChartCard, { type AreaSeriesItem } from './ShadcnAreaChartCard.svelte';

	type ProductMarginSummary = {
		name: string;
		margin: number | null;
		revenue: number;
		cost: number;
		profit?: number;
	};

	type MarginTrendPoint = {
		date: string;
		total: number;
		revenue: number;
		cost: number;
		byProduct: Record<string, number>;
	};

	let {
		data = [] as ProductMarginSummary[],
		trendData = [] as MarginTrendPoint[],
		loading = false
	}: {
		data?: ProductMarginSummary[];
		trendData?: MarginTrendPoint[];
		loading?: boolean;
	} = $props();

	const palette = [
		'var(--chart-1)',
		'var(--chart-2)',
		'var(--chart-3)',
		'var(--chart-4)',
		'var(--chart-5)'
	];

	// Ambil produk dari summary maupun dari trendData agar semua produk tampil
	let productNames = $derived.by(() => {
		const names: string[] = [];
		for (const item of data) {
			if (!names.includes(item.name)) names.push(item.name);
		}
		for (const pt of trendData) {
			for (const k of Object.keys(pt.byProduct || {})) {
				if (!names.includes(k)) names.push(k);
			}
		}
		return names;
	});

	let series = $derived<AreaSeriesItem[]>(
		productNames.length > 0
			? productNames.map((name, idx) => ({
					key: `p${idx}`,
					label: name,
					color: palette[idx % palette.length]
				}))
			: [{ key: 'total', label: 'Margin / Laba', color: 'var(--chart-1)' }]
	);

	let chartConfig = $derived.by<ChartConfig>(() => {
		const cfg: ChartConfig = {};
		for (const s of series) {
			cfg[s.key] = { label: s.label, color: s.color };
		}
		return cfg;
	});

	let normalizedData = $derived.by(() => {
		return trendData.map((pt) => {
			const row: Record<string, any> = {
				date: pt.date,
				total: pt.total
			};
			productNames.forEach((name, idx) => {
				row[`p${idx}`] = pt.byProduct?.[name] ?? 0;
			});
			return row;
		});
	});

	let totalProfitPeriod = $derived(
		data.reduce((s, d) => s + (d.profit ?? (d.revenue - d.cost)), 0)
	);

	function fmtIDR(v: number): string {
		return 'Rp ' + v.toLocaleString('id-ID');
	}

	function fmtYAxis(v: number): string {
		if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')} jt`;
		if (v >= 1_000) return `${Math.round(v / 1_000)} rb`;
		return `${Math.round(v)}`;
	}
</script>

<ShadcnAreaChartCard
	title="Margin Per Produk"
	description="Perkembangan laba/margin harian per produk"
	badgeText={fmtIDR(totalProfitPeriod)}
	data={normalizedData}
	{series}
	config={chartConfig}
	{loading}
	emptyText="Belum ada data penjualan produk"
	valueFormatter={fmtIDR}
	yAxisFormatter={fmtYAxis}
>
	{#snippet footer()}
		{#if data.length > 0}
			<div class="overflow-x-auto">
				<table class="w-full text-xs">
					<thead>
						<tr class="border-b border-border/60 text-muted-foreground">
							<th class="pb-1.5 text-left font-medium">Produk</th>
							<th class="pb-1.5 text-right font-medium">Penjualan</th>
							<th class="pb-1.5 text-right font-medium">HPP</th>
							<th class="pb-1.5 text-right font-medium">Margin</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-border/40">
						{#each data as d, i}
							{@const profit = d.profit ?? (d.revenue - d.cost)}
							<tr>
								<td class="py-1.5 pr-2">
									<div class="flex items-center gap-2">
										<span
											class="inline-block size-2.5 shrink-0 rounded-[2px]"
											style="background: {palette[i % palette.length]}"
										></span>
										<span class="truncate font-medium text-foreground">{d.name}</span>
									</div>
								</td>
								<td class="py-1.5 text-right font-mono text-muted-foreground tabular-nums">
									{fmtIDR(d.revenue)}
								</td>
								<td class="py-1.5 text-right font-mono text-muted-foreground tabular-nums">
									{fmtIDR(d.cost)}
								</td>
								<td class="py-1.5 text-right font-mono tabular-nums">
									<span class="font-semibold text-foreground">{fmtIDR(profit)}</span>
									<span
										class="ml-1 inline-block rounded px-1 py-0.5 text-[10px] font-semibold {d.revenue <= 0
											? 'bg-muted text-muted-foreground'
											: d.margin !== null && d.margin >= 20
												? 'bg-primary/10 text-primary'
												: d.margin !== null && d.margin >= 0
													? 'bg-amber-500/10 text-amber-600'
													: 'bg-destructive/10 text-destructive'}"
									>
										{d.revenue > 0 && d.margin !== null ? `${d.margin}%` : '-'}
									</span>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p class="text-xs text-muted-foreground">Belum ada rincian produk pada periode ini.</p>
		{/if}
	{/snippet}
</ShadcnAreaChartCard>

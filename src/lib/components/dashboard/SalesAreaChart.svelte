<script lang="ts">
	import type { ChartConfig } from '$lib/components/ui/chart';
	import ShadcnAreaChartCard from './ShadcnAreaChartCard.svelte';

	let {
		data = [] as Array<{ date: string; total: number; count?: number }>,
		loading = false,
		color = 'var(--chart-1)',
		label = 'Penjualan'
	}: {
		data?: Array<{ date: string; total: number; count?: number }>;
		loading?: boolean;
		color?: string;
		label?: string;
	} = $props();

	let totalPeriod = $derived(data.reduce((s, d) => s + Number(d.total || 0), 0));

	const chartConfig = $derived({
		total: {
			label,
			color
		}
	} satisfies ChartConfig);

	const series = $derived([{ key: 'total', label, color }]);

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
	title={label}
	description="Grafik penjualan harian (otomatis menyesuaikan aktivitas)"
	badgeText={fmtIDR(totalPeriod)}
	{data}
	{series}
	config={chartConfig}
	{loading}
	emptyText="Belum ada data penjualan"
	valueFormatter={fmtIDR}
	yAxisFormatter={fmtYAxis}
/>

<script lang="ts">
	import type { ChartConfig } from '$lib/components/ui/chart';
	import ShadcnAreaChartCard from './ShadcnAreaChartCard.svelte';

	let {
		data = [] as Array<{ date: string; totalKg: number }>,
		loading = false
	}: {
		data?: Array<{ date: string; totalKg: number }>;
		loading?: boolean;
	} = $props();

	let totalPeriodKg = $derived(data.reduce((s, d) => s + Number(d.totalKg || 0), 0));

	const chartConfig = {
		totalKg: {
			label: 'Produksi',
			color: 'var(--chart-2)'
		}
	} satisfies ChartConfig;

	const series = [{ key: 'totalKg', label: 'Produksi', color: 'var(--chart-2)' }];

	function fmtKg(v: number): string {
		return `${v.toLocaleString('id-ID')} kg`;
	}

	function fmtYAxis(v: number): string {
		return `${Math.round(v).toLocaleString('id-ID')} kg`;
	}
</script>

<ShadcnAreaChartCard
	title="Tren Produksi"
	description="Volume singkong terolah harian (otomatis menyesuaikan produksi)"
	badgeText={fmtKg(totalPeriodKg)}
	{data}
	{series}
	config={chartConfig}
	{loading}
	emptyText="Belum ada data produksi"
	valueFormatter={fmtKg}
	yAxisFormatter={fmtYAxis}
/>

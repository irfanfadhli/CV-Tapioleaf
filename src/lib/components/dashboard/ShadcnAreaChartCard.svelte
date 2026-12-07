<script lang="ts">
	import type { Snippet } from 'svelte';
	import { curveMonotoneX } from 'd3-shape';
	import { Area, AreaChart, LinearGradient } from 'layerchart';
	import * as Card from '$lib/components/ui/card';
	import * as Chart from '$lib/components/ui/chart';
	import SkeletonWidget from './SkeletonWidget.svelte';

	export type AreaSeriesItem = {
		key: string;
		label: string;
		color: string;
	};

	let {
		title,
		description = '',
		badgeText = '',
		data = [] as Array<Record<string, any>>,
		series = [] as AreaSeriesItem[],
		config = {} as Chart.ChartConfig,
		loading = false,
		emptyText = 'Belum ada data',
		valueFormatter = (v: number) => v.toLocaleString('id-ID'),
		yAxisFormatter = (v: number) => v.toLocaleString('id-ID'),
		footer
	}: {
		title: string;
		description?: string;
		badgeText?: string;
		data?: Array<Record<string, any>>;
		series?: AreaSeriesItem[];
		config?: Chart.ChartConfig;
		loading?: boolean;
		emptyText?: string;
		valueFormatter?: (v: number) => string;
		yAxisFormatter?: (v: number) => string;
		footer?: Snippet;
	} = $props();

	let chartData = $derived(
		data.map((d) => ({
			...d,
			dateObj: new Date(`${d.date}T00:00:00+07:00`)
		}))
	);

	let maxY = $derived.by(() => {
		let max = 0;
		for (const row of data) {
			for (const s of series) {
				const val = Number(row[s.key] ?? 0);
				if (val > max) max = val;
			}
		}
		return max > 0 ? max * 1.15 : 100;
	});

	function formatShortDate(d: unknown): string {
		const dt = d instanceof Date ? d : new Date(String(d));
		if (isNaN(dt.getTime())) return '';
		return dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
	}

	function formatTooltipDate(d: unknown): string {
		const dt = d instanceof Date ? d : new Date(String(d));
		if (isNaN(dt.getTime())) return '';
		return dt.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
	}
</script>

<Card.Root class="rounded-xl border bg-card py-0 shadow-sm gap-0">
	<Card.Header class="flex flex-row items-start justify-between gap-2 px-5 pt-5 pb-2">
		<div class="space-y-0.5">
			<Card.Title class="text-sm font-semibold text-foreground">{title}</Card.Title>
			{#if description}
				<Card.Description class="text-xs text-muted-foreground">{description}</Card.Description>
			{/if}
		</div>
		{#if badgeText}
			<span class="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
				{badgeText}
			</span>
		{/if}
	</Card.Header>

	<Card.Content class="px-5 pt-2 pb-5">
		{#if loading}
			<SkeletonWidget height="h-52" />
		{:else if chartData.length === 0 || series.length === 0}
			<div class="flex h-52 items-center justify-center text-sm text-muted-foreground">{emptyText}</div>
		{:else}
			<Chart.Container {config} class="h-52 w-full aspect-auto">
				<AreaChart
					data={chartData}
					x="dateObj"
					{series}
					yDomain={[0, maxY]}
					padding={{ left: 52, right: 12, top: 10, bottom: 24 }}
					props={{
						xAxis: {
							format: formatShortDate,
							tickSpacing: 88
						},
						yAxis: {
							format: yAxisFormatter,
							ticks: 4
						},
						grid: {
							x: false,
							y: true
						}
					}}
				>
					{#snippet marks({ context })}
						{#each context.series.visibleSeries as s (s.key)}
							<LinearGradient stops={[s.color || 'var(--chart-1)', 'transparent']} vertical>
								{#snippet children({ gradient })}
									<Area
										seriesKey={s.key}
										fill={gradient}
										fillOpacity={0.28}
										curve={curveMonotoneX}
										line={{ stroke: s.color || 'var(--chart-1)', class: 'stroke-2' }}
									/>
								{/snippet}
							</LinearGradient>
						{/each}
					{/snippet}
					{#snippet tooltip()}
						<Chart.Tooltip labelFormatter={formatTooltipDate}>
							{#snippet formatter({ value, name, item })}
								{@const itemColor = item.config?.color || item.color}
								<div class="flex w-full items-center justify-between gap-4">
									<div class="flex items-center gap-1.5">
										<span
											class="inline-block size-2.5 shrink-0 rounded-[2px]"
											style="background: {itemColor}"
										></span>
										<span class="text-muted-foreground">{name}</span>
									</div>
									<span class="font-mono font-semibold text-foreground tabular-nums">
										{valueFormatter(Number(value ?? 0))}
									</span>
								</div>
							{/snippet}
						</Chart.Tooltip>
					{/snippet}
				</AreaChart>
			</Chart.Container>
		{/if}

		{#if footer}
			<div class="mt-3 border-t border-border/60 pt-3">
				{@render footer()}
			</div>
		{/if}
	</Card.Content>
</Card.Root>

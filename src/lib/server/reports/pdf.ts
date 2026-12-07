import PDFDocument from 'pdfkit';
import type { SalesReport, StockReport, ProductionReport } from './service';
import { reportStatusLabel, reportTypeLabel } from '$lib/utils';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN = 36;
const CONTENT_WIDTH = A4_WIDTH - MARGIN * 2;

type TableCol = { label: string; width: number; align?: 'left' | 'right' | 'center' };
type CellValue = string | { text: string; color?: string };

function fmtIDR(v: number): string {
	return `Rp ${v.toLocaleString('id-ID')}`;
}

function fmtDateID(d: Date | string): string {
	const date = typeof d === 'string' ? new Date(d) : d;
	return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function drawHeader(doc: InstanceType<typeof PDFDocument>, title: string, periodLabel: string, printTime: string) {
	doc.font('Helvetica-Bold').fontSize(18).fillColor('#0f172a').text('CV TapioLeaf', MARGIN, MARGIN, {
		align: 'center',
		width: CONTENT_WIDTH
	});
	doc.font('Helvetica-Bold').fontSize(13).text(title, { align: 'center', width: CONTENT_WIDTH });
	doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(`Periode: ${periodLabel}`, { align: 'center', width: CONTENT_WIDTH });
	doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(`Dicetak: ${printTime}`, { align: 'center', width: CONTENT_WIDTH });
	doc.moveDown(0.7);
	doc.moveTo(MARGIN, doc.y).lineTo(A4_WIDTH - MARGIN, doc.y).lineWidth(0.5).stroke('#cbd5e1');
	doc.moveDown(0.8);
	doc.fillColor('#1e293b');
}

function drawFooter(doc: InstanceType<typeof PDFDocument>, pageNum: number, totalPages: number) {
	// Place inside printable margin (A4_HEIGHT - MARGIN) so PDFKit never triggers an extra blank page
	const footerY = A4_HEIGHT - MARGIN + 8;
	doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text(
		`Halaman ${pageNum} dari ${totalPages}`,
		MARGIN,
		footerY,
		{ align: 'center', width: CONTENT_WIDTH, height: 12, lineBreak: false }
	);
}

function drawTableHeader(doc: InstanceType<typeof PDFDocument>, cols: TableCol[]) {
	const tableTop = doc.y;
	doc.rect(MARGIN, tableTop, CONTENT_WIDTH, 20).fill('#f1f5f9');
	doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1e293b');
	let x = MARGIN;
	for (const col of cols) {
		doc.text(col.label, x + 6, tableTop + 6, {
			align: col.align || 'left',
			width: col.width - 12,
			lineBreak: false
		});
		x += col.width;
	}
	doc.y = tableTop + 24;
	doc.fillColor('#1e293b');
}

function drawTableRow(
	doc: InstanceType<typeof PDFDocument>,
	cols: TableCol[],
	cells: CellValue[],
	opts?: { bold?: boolean; bg?: string; rowHeight?: number }
) {
	const y = doc.y;
	const rowHeight = opts?.rowHeight ?? 20;
	if (opts?.bg) {
		doc.rect(MARGIN, y - 3, CONTENT_WIDTH, rowHeight).fill(opts.bg);
	}
	doc.font(opts?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
	let x = MARGIN;
	for (let i = 0; i < cols.length; i++) {
		const col = cols[i];
		const raw = cells[i] ?? '';
		const text = typeof raw === 'string' ? raw : raw.text;
		const color = typeof raw === 'string' ? (opts?.bold ? '#0f172a' : '#334155') : (raw.color ?? '#334155');
		doc.fillColor(color);
		if (text) {
			doc.text(text, x + 6, y + 2, {
				align: col.align || 'left',
				width: col.width - 12,
				ellipsis: true,
				lineBreak: false
			});
		}
		x += col.width;
	}
	doc.fillColor('#1e293b');
	doc.y = y + rowHeight;
}

function checkPageBreak(doc: InstanceType<typeof PDFDocument>, cols: TableCol[], neededY = 740) {
	if (doc.y > neededY) {
		doc.addPage();
		doc.y = MARGIN;
		drawTableHeader(doc, cols);
	}
}

function drawSalesReport(doc: InstanceType<typeof PDFDocument>, data: SalesReport, periodLabel: string, printTime: string) {
	drawHeader(doc, 'LAPORAN PENJUALAN', periodLabel, printTime);

	// Summary
	doc.font('Helvetica-Bold').fontSize(11).fillColor('#1b5e20').text('Ringkasan', MARGIN);
	doc.font('Helvetica').fontSize(9).fillColor('#334155');
	doc.text(`Total Transaksi: ${data.summary.totalTransactions} transaksi`, MARGIN + 10);
	doc.text(`Total Nilai: ${fmtIDR(data.summary.totalValue)}`, MARGIN + 10);
	doc.text(`Lunas: ${data.summary.paidCount} transaksi`, MARGIN + 10);
	doc.text(`Menunggu Pembayaran: ${data.summary.awaitingCount} transaksi`, MARGIN + 10);
	if (data.summary.draftCount > 0) {
		doc.fillColor('#854d0e').text(`Draft (belum dihitung): ${data.summary.draftCount} nota (${fmtIDR(data.summary.draftValue)})`, MARGIN + 10);
	}
	doc.fillColor('#1e293b');
	doc.moveDown(0.8);

	const cols: TableCol[] = [
		{ label: 'Tanggal', width: 78 },
		{ label: 'Pembeli', width: 135 },
		{ label: 'Tipe', width: 130 },
		{ label: 'Total', width: 100, align: 'right' },
		{ label: 'Status', width: 80, align: 'center' }
	];

	drawTableHeader(doc, cols);

	for (const r of data.rows) {
		checkPageBreak(doc, cols, 740);
		const typeLabel = r.type === 'sale' && r.netWeight
			? `${reportTypeLabel(r.type)} (${r.netWeight.toLocaleString('id-ID')} kg)`
			: reportTypeLabel(r.type);
		drawTableRow(doc, cols, [
			fmtDateID(r.date),
			r.buyerName,
			typeLabel,
			fmtIDR(r.total),
			r.isDraft ? 'Draft' : reportStatusLabel(r.status)
		]);
	}

	checkPageBreak(doc, cols, 730);
	drawTableRow(
		doc,
		cols,
		['Total', '', `${data.totalRow.count} transaksi`, fmtIDR(data.totalRow.value), ''],
		{ bold: true, bg: '#f8fafc', rowHeight: 20 }
	);
}

function drawStockReport(doc: InstanceType<typeof PDFDocument>, data: StockReport, periodLabel: string, printTime: string) {
	drawHeader(doc, 'LAPORAN STOK', periodLabel, printTime);

	doc.font('Helvetica-Bold').fontSize(11).fillColor('#1b5e20').text('Posisi Stok Per Produk', MARGIN);
	doc.moveDown(0.5);
	doc.fillColor('#1e293b');

	const cols: TableCol[] = [
		{ label: 'Produk', width: 223 },
		{ label: 'Stok Sekarang', width: 100, align: 'right' },
		{ label: 'Jumlah Karung', width: 100, align: 'right' },
		{ label: 'Status', width: 100, align: 'center' }
	];

	drawTableHeader(doc, cols);

	for (const r of data.rows) {
		checkPageBreak(doc, cols, 740);
		const isSafe = Number(r.closing) > Number(r.minimumStock);
		drawTableRow(doc, cols, [
			`${r.name} (${r.code})`,
			`${r.closing.toLocaleString('id-ID')} kg`,
			`${r.realSackCount.toLocaleString('id-ID')} karung`,
			{ text: isSafe ? 'Aman' : 'Di bawah minimum', color: isSafe ? '#166534' : '#991b1b' }
		]);
	}

	checkPageBreak(doc, cols, 730);
	drawTableRow(
		doc,
		cols,
		[
			'Total',
			`${data.totalRow.closing.toLocaleString('id-ID')} kg`,
			`${(data.totalRow.totalSacks ?? 0).toLocaleString('id-ID')} karung`,
			''
		],
		{ bold: true, bg: '#f8fafc', rowHeight: 20 }
	);
}

function drawProductionReport(doc: InstanceType<typeof PDFDocument>, data: ProductionReport, periodLabel: string, printTime: string) {
	drawHeader(doc, 'LAPORAN PRODUKSI', periodLabel, printTime);

	doc.font('Helvetica-Bold').fontSize(11).fillColor('#1b5e20').text('Ringkasan Produksi', MARGIN);
	doc.font('Helvetica').fontSize(9).fillColor('#334155');
	doc.text(`Total Produksi: ${data.summary.totalKg.toLocaleString('id-ID')} kg`, MARGIN + 10);
	doc.text(`Jumlah Batch: ${data.summary.totalBatches}`, MARGIN + 10);
	doc.moveDown(0.8);
	doc.fillColor('#1e293b');

	const cols: TableCol[] = [
		{ label: 'Tanggal', width: 85 },
		{ label: 'Produk', width: 180 },
		{ label: 'Quantity (kg)', width: 108, align: 'right' },
		{ label: 'Batch', width: 150 }
	];

	drawTableHeader(doc, cols);

	for (const r of data.rows) {
		checkPageBreak(doc, cols, 740);
		drawTableRow(doc, cols, [
			fmtDateID(r.date),
			r.productName,
			`${r.quantityKg.toLocaleString('id-ID')} kg`,
			r.batch || '-'
		]);
	}

	checkPageBreak(doc, cols, 730);
	drawTableRow(
		doc,
		cols,
		['Total', '', `${data.totalRow.totalKg.toLocaleString('id-ID')} kg`, `${data.totalRow.totalBatches} batch`],
		{ bold: true, bg: '#f8fafc', rowHeight: 20 }
	);
}

function drawEmptyState(doc: InstanceType<typeof PDFDocument>, printTime: string) {
	drawHeader(doc, 'LAPORAN', '-', printTime);
	doc.moveDown(2);
	doc.font('Helvetica-Oblique').fontSize(10).fillColor('#94a3b8').text('Tidak ada data pada periode ini.', MARGIN, doc.y, {
		align: 'center',
		width: CONTENT_WIDTH
	});
}

export function generateReportPDF(
	type: string,
	data: SalesReport | StockReport | ProductionReport,
	periodLabel: string
): InstanceType<typeof PDFDocument> {
	const doc = new PDFDocument({ margin: MARGIN, size: 'A4', autoFirstPage: false, bufferPages: true });
	const printTime = new Date().toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short' });

	doc.addPage();

	const hasData = type === 'stock' ? (data as StockReport).rows?.length > 0 : type === 'production' ? (data as ProductionReport).rows?.length > 0 : type === 'sales' ? (data as SalesReport).rows?.length > 0 : false;

	if (!hasData) {
		drawEmptyState(doc, printTime);
	} else if (type === 'sales') {
		drawSalesReport(doc, data as SalesReport, periodLabel, printTime);
	} else if (type === 'stock') {
		drawStockReport(doc, data as StockReport, periodLabel, printTime);
	} else if (type === 'production') {
		drawProductionReport(doc, data as ProductionReport, periodLabel, printTime);
	}

	const range = doc.bufferedPageRange();
	for (let i = range.start; i < range.start + range.count; i++) {
		doc.switchToPage(i);
		drawFooter(doc, i - range.start + 1, range.count);
	}

	doc.end();
	return doc;
}

export function pdfToBuffer(doc: InstanceType<typeof PDFDocument>): Promise<Buffer> {
	const buffers: Buffer[] = [];
	doc.on('data', (chunk: Buffer) => buffers.push(chunk));
	return new Promise<Buffer>((resolve) => {
		doc.on('end', () => resolve(Buffer.concat(buffers)));
	});
}

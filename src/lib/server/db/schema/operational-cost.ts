import { pgTable, text, varchar, numeric, date, timestamp, index } from 'drizzle-orm/pg-core';
import { user } from '../auth.schema';

export const OPERATIONAL_COST_TYPES = [
	'gaji',
	'listrik',
	'transportasi',
	'bongkar_muat',
	'perawatan',
	'lain_lain'
] as const;

export type OperationalCostType = (typeof OPERATIONAL_COST_TYPES)[number];

export const biayaOperasional = pgTable(
	'biaya_operasional',
	{
		id: text('id')
			.$defaultFn(() => crypto.randomUUID())
			.primaryKey(),
		jenis: varchar('jenis', { length: 32, enum: OPERATIONAL_COST_TYPES }).notNull(),
		jumlah: numeric('jumlah', { precision: 14, scale: 2 }).notNull(),
		tanggal: date('tanggal', { mode: 'string' }).notNull(),
		catatan: varchar('catatan', { length: 255 }),
		createdBy: text('created_by').references(() => user.id),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [index('biaya_operasional_tanggal_idx').on(table.tanggal)]
);

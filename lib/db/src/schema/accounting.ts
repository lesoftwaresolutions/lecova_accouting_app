import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const profilesTable = pgTable("profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  fullName: text("full_name").notNull(),
  businessType: text("business_type").notNull().default("sole_trader"),
  utrNumber: text("utr_number"),
  accountingBasis: text("accounting_basis").notNull().default("cash"),
  taxYearStart: text("tax_year_start").notNull().default("6 April"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const businessesTable = pgTable("businesses", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: uuid("owner_id").references(() => profilesTable.id),
  name: text("name").notNull(),
  type: text("type").notNull().default("sole_trader"),
  vatRegistered: boolean("vat_registered").notNull().default(false),
  vatNumber: text("vat_number"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const clientsTable = pgTable("clients", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  email: text("email"),
  address: text("address"),
});

export const invoicesTable = pgTable("invoices", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  clientId: uuid("client_id").references(() => clientsTable.id),
  invoiceNumber: text("invoice_number").notNull(),
  issueDate: date("issue_date", { mode: "string" }).notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  lineItems: jsonb("line_items").notNull().default([]),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
  status: text("status").notNull().default("draft"),
});

export const transactionsTable = pgTable("accounting_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  kind: text("kind").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  source: text("source"),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  category: text("category").notNull(),
  allowable: boolean("allowable").notNull().default(true),
  taxYear: text("tax_year").notNull(),
  receiptUrl: text("receipt_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mileageLogsTable = pgTable("mileage_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  date: date("date", { mode: "string" }).notNull(),
  purpose: text("purpose").notNull(),
  miles: numeric("miles", { precision: 12, scale: 2 }).notNull(),
  rateUsed: numeric("rate_used", { precision: 6, scale: 2 }).notNull().default("0.45"),
  amountClaimed: numeric("amount_claimed", { precision: 12, scale: 2 }).notNull(),
  taxYear: text("tax_year").notNull(),
});

export const vatReturnsTable = pgTable("vat_returns", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  periodStart: date("period_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  outputVat: numeric("output_vat", { precision: 12, scale: 2 }).notNull().default("0"),
  inputVat: numeric("input_vat", { precision: 12, scale: 2 }).notNull().default("0"),
  netVatDue: numeric("net_vat_due", { precision: 12, scale: 2 }).notNull().default("0"),
  submitted: boolean("submitted").notNull().default(false),
});

export const payrollEmployeesTable = pgTable("payroll_employees", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  fullName: text("full_name").notNull(),
  annualSalary: numeric("annual_salary", { precision: 12, scale: 2 }).notNull().default("0"),
  niNumber: text("ni_number"),
  active: boolean("active").notNull().default(true),
});

export const payrollRunsTable = pgTable("payroll_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  payDate: date("pay_date", { mode: "string" }).notNull(),
  periodLabel: text("period_label").notNull(),
  status: text("status").notNull().default("estimate"),
});

export const payslipsTable = pgTable("payslips", {
  id: uuid("id").defaultRandom().primaryKey(),
  payrollRunId: uuid("payroll_run_id").notNull().references(() => payrollRunsTable.id),
  employeeId: uuid("employee_id").notNull().references(() => payrollEmployeesTable.id),
  grossPay: numeric("gross_pay", { precision: 12, scale: 2 }).notNull().default("0"),
  tax: numeric("tax", { precision: 12, scale: 2 }).notNull().default("0"),
  ni: numeric("ni", { precision: 12, scale: 2 }).notNull().default("0"),
  netPay: numeric("net_pay", { precision: 12, scale: 2 }).notNull().default("0"),
});

export const selfAssessmentSummariesTable = pgTable("self_assessment_summaries", {
  id: uuid("id").defaultRandom().primaryKey(),
  profileId: uuid("profile_id").notNull().references(() => profilesTable.id),
  taxYear: text("tax_year").notNull(),
  totalTurnover: numeric("total_turnover", { precision: 12, scale: 2 }).notNull().default("0"),
  totalAllowableExpenses: numeric("total_allowable_expenses", { precision: 12, scale: 2 }).notNull().default("0"),
  netProfit: numeric("net_profit", { precision: 12, scale: 2 }).notNull().default("0"),
  expenseBreakdown: jsonb("expense_breakdown").notNull().default([]),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const categoriesTable = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  hmrcBox: text("hmrc_box"),
  isDisallowable: boolean("is_disallowable").notNull().default(false),
});

export const insertTransactionSchema = createInsertSchema(transactionsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertTransaction = z.infer<typeof insertTransactionSchema>;
export type Transaction = typeof transactionsTable.$inferSelect;

export const insertMileageSchema = createInsertSchema(mileageLogsTable).omit({ id: true });
export type InsertMileage = z.infer<typeof insertMileageSchema>;
export type Mileage = typeof mileageLogsTable.$inferSelect;
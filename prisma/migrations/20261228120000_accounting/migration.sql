-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'COGS', 'EXPENSE');

-- CreateEnum
CREATE TYPE "JournalKind" AS ENUM ('MANUAL', 'TRANSFER');

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "key" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "isMoney" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'Cash',
    "reference" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vendor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "accountId" TEXT NOT NULL,
    "paidFromId" TEXT NOT NULL,
    "vendorId" TEXT,
    "amount" INTEGER NOT NULL,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "taxClaimed" BOOLEAN NOT NULL DEFAULT false,
    "reference" TEXT,
    "notes" TEXT,
    "receiptUrl" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bill" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "billNo" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "total" INTEGER NOT NULL,
    "taxAmount" INTEGER NOT NULL DEFAULT 0,
    "taxClaimed" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "receiptUrl" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillLine" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER NOT NULL,

    CONSTRAINT "BillLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillPayment" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "reference" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "JournalKind" NOT NULL DEFAULT 'MANUAL',
    "date" DATE NOT NULL,
    "reference" TEXT,
    "notes" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "description" TEXT,
    "debit" INTEGER NOT NULL DEFAULT 0,
    "credit" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountingSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "gstRegistered" BOOLEAN NOT NULL DEFAULT false,
    "gstin" TEXT,
    "legalName" TEXT,
    "gstRate" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "gstFrom" DATE,
    "claimInputTax" BOOLEAN NOT NULL DEFAULT false,
    "lockDate" DATE,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountingSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_key_key" ON "Account"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Account_code_key" ON "Account"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Account_name_key" ON "Account"("name");

-- CreateIndex
CREATE INDEX "OrderPayment_orderId_idx" ON "OrderPayment"("orderId");

-- CreateIndex
CREATE INDEX "OrderPayment_date_idx" ON "OrderPayment"("date");

-- CreateIndex
CREATE UNIQUE INDEX "Vendor_name_key" ON "Vendor"("name");

-- CreateIndex
CREATE INDEX "Expense_date_idx" ON "Expense"("date");

-- CreateIndex
CREATE INDEX "Bill_date_idx" ON "Bill"("date");

-- CreateIndex
CREATE UNIQUE INDEX "Bill_vendorId_billNo_key" ON "Bill"("vendorId", "billNo");

-- CreateIndex
CREATE INDEX "BillLine_billId_idx" ON "BillLine"("billId");

-- CreateIndex
CREATE INDEX "BillPayment_billId_idx" ON "BillPayment"("billId");

-- CreateIndex
CREATE INDEX "BillPayment_date_idx" ON "BillPayment"("date");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_number_key" ON "JournalEntry"("number");

-- CreateIndex
CREATE INDEX "JournalEntry_date_idx" ON "JournalEntry"("date");

-- CreateIndex
CREATE INDEX "JournalLine_journalId_idx" ON "JournalLine"("journalId");

-- AddForeignKey
ALTER TABLE "OrderPayment" ADD CONSTRAINT "OrderPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPayment" ADD CONSTRAINT "OrderPayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_paidFromId_fkey" FOREIGN KEY ("paidFromId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillLine" ADD CONSTRAINT "BillLine_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillLine" ADD CONSTRAINT "BillLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillPayment" ADD CONSTRAINT "BillPayment_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillPayment" ADD CONSTRAINT "BillPayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The starting chart of accounts and preferences. Added here (not in the seed)
-- so an existing shop gets them with the deploy.
INSERT INTO "Account" ("id", "key", "code", "name", "type", "isMoney", "description", "updatedAt") VALUES
  ('acc_cash',        'cash',            '1000', 'Cash In Hand',              'ASSET',     true,  'Cash collected on delivery and at the counter', now()),
  ('acc_bank',        'bank',            '1010', 'Bank Account',              'ASSET',     true,  'The business current account', now()),
  ('acc_gateway',     'gateway',         '1020', 'Payment Gateway',           'ASSET',     true,  'Online payments held by Cashfree / Razorpay until they are paid out to the bank', now()),
  ('acc_receivable',  'receivable',      '1100', 'Accounts Receivable',       'ASSET',     false, 'What customers still owe', now()),
  ('acc_input_gst',   'input_gst',       '1200', 'Input GST',                 'ASSET',     false, 'GST paid on purchases that can be claimed back', now()),
  ('acc_equipment',   NULL,              '1500', 'Furniture & Equipment',     'ASSET',     false, NULL, now()),
  ('acc_payable',     'payable',         '2000', 'Accounts Payable',          'LIABILITY', false, 'What is still owed to vendors', now()),
  ('acc_output_gst',  'output_gst',      '2100', 'GST Payable',               'LIABILITY', false, 'GST collected on sales', now()),
  ('acc_loans',       NULL,              '2200', 'Loans',                     'LIABILITY', false, NULL, now()),
  ('acc_capital',     NULL,              '3000', 'Owner''s Capital',          'EQUITY',    false, NULL, now()),
  ('acc_drawings',    NULL,              '3100', 'Owner''s Drawings',         'EQUITY',    false, NULL, now()),
  ('acc_opening',     NULL,              '3900', 'Opening Balance Equity',    'EQUITY',    false, 'The other side of opening balances', now()),
  ('acc_sales',       'sales',           '4000', 'Food Sales',                'INCOME',    false, NULL, now()),
  ('acc_delivery',    'delivery_income', '4010', 'Delivery Charges',          'INCOME',    false, NULL, now()),
  ('acc_membership',  'membership',      '4020', 'Membership Income',         'INCOME',    false, NULL, now()),
  ('acc_discounts',   'discounts',       '4100', 'Discounts Given',           'INCOME',    false, 'Coupons and member discounts (reduces income)', now()),
  ('acc_refunds',     'refunds',         '4110', 'Sales Refunds',             'INCOME',    false, 'Refunded orders (reduces income)', now()),
  ('acc_other_inc',   NULL,              '4900', 'Other Income',              'INCOME',    false, NULL, now()),
  ('acc_groceries',   NULL,              '5000', 'Groceries & Raw Materials', 'COGS',      false, NULL, now()),
  ('acc_packaging',   NULL,              '5010', 'Packaging',                 'COGS',      false, NULL, now()),
  ('acc_gas',         NULL,              '5020', 'Cooking Gas & Fuel',        'COGS',      false, NULL, now()),
  ('acc_salaries',    NULL,              '6000', 'Salaries & Wages',          'EXPENSE',   false, NULL, now()),
  ('acc_rent',        NULL,              '6010', 'Rent',                      'EXPENSE',   false, NULL, now()),
  ('acc_utilities',   NULL,              '6020', 'Electricity & Water',       'EXPENSE',   false, NULL, now()),
  ('acc_transport',   NULL,              '6030', 'Delivery & Transport',      'EXPENSE',   false, NULL, now()),
  ('acc_marketing',   NULL,              '6040', 'Advertising & Marketing',   'EXPENSE',   false, NULL, now()),
  ('acc_software',    NULL,              '6050', 'Phone, Internet & Software','EXPENSE',   false, NULL, now()),
  ('acc_repairs',     NULL,              '6060', 'Repairs & Maintenance',     'EXPENSE',   false, NULL, now()),
  ('acc_bank_fees',   'bank_fees',       '6070', 'Bank & Gateway Charges',    'EXPENSE',   false, NULL, now()),
  ('acc_professional',NULL,              '6080', 'Professional Fees',         'EXPENSE',   false, NULL, now()),
  ('acc_other_exp',   NULL,              '6900', 'Other Expenses',            'EXPENSE',   false, NULL, now());

INSERT INTO "AccountingSetting" ("id", "updatedAt") VALUES (1, now());

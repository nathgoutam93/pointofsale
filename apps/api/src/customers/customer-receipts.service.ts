import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { invoiceDue, type CustomerReceiptMode } from '@pos/contracts';
import { InvoiceStatus, Prisma, UserRole, WalletTxnType } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { isFallback } from '../common/mode';
import { round2, toNumber } from '../common/numbers';
import { assertRegisterOpen } from '../common/register-open';
import type { SessionUser } from '../common/types';
import { SequenceService } from '../sequences/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { CustomersService, walletTxnAuthor } from './customers.service';
import { OPENING_BALANCE_LABEL } from './receivables.service';

export type CustomerReceiptInput = {
  amount: number;
  mode: CustomerReceiptMode;
  reference?: string;
  note?: string;
  /** Pay only these bills, in this order; otherwise every unpaid bill, oldest first. */
  invoiceIds?: string[];
};

const receiptInclude = {
  allocations: { select: { invoiceId: true, openingBalanceId: true, amount: true, invoice: { select: { invoiceNo: true } } } }
} satisfies Prisma.CustomerReceiptInclude;
type ReceiptRow = Prisma.CustomerReceiptGetPayload<{ include: typeof receiptInclude }>;

function receiptView(receipt: ReceiptRow, outstandingAfter?: number) {
  return {
    id: receipt.id,
    receiptNo: receipt.receiptNo,
    branchId: receipt.branchId,
    customerId: receipt.customerId,
    amount: toNumber(receipt.amount),
    mode: receipt.mode,
    reference: receipt.reference,
    note: receipt.note,
    advance: toNumber(receipt.advance),
    createdByName: receipt.createdByName,
    createdAt: receipt.createdAt.toISOString(),
    cancelledAt: receipt.cancelledAt?.toISOString() ?? null,
    cancelledByName: receipt.cancelledByName,
    cancelReason: receipt.cancelReason,
    allocations: receipt.allocations.map((a) => ({ invoiceId: a.invoiceId, invoiceNo: a.invoice?.invoiceNo ?? OPENING_BALANCE_LABEL, amount: toNumber(a.amount) })),
    ...(outstandingAfter === undefined ? {} : { outstandingAfter })
  };
}

const dueOn = (bill: { grandTotal: Prisma.Decimal; paidTotal: Prisma.Decimal; creditedTotal: Prisma.Decimal }) =>
  invoiceDue({ grandTotal: toNumber(bill.grandTotal), paidTotal: toNumber(bill.paidTotal), creditedTotal: toNumber(bill.creditedTotal) });

const modeLabel = (mode: CustomerReceiptMode) => mode.replace('_', ' ').toLowerCase();

/**
 * Money received from a customer against their credit bills (their khata), not tied to one
 * bill: it pays their unpaid bills oldest first (or the ones picked), and what is left goes to
 * their wallet as an advance. Each bill's paidTotal and status change as if it were paid at the
 * counter, so what is owed, due dates, ageing and returns work as before.
 */
@Injectable()
export class CustomerReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly customers: CustomersService,
    private readonly sequences: SequenceService,
    private readonly audit: AuditService
  ) {}

  /** The customer, if `branchId` may use them; never the walk-in customer. */
  private async usableCustomer(client: Prisma.TransactionClient | PrismaService, branchId: string, customerId: string) {
    const scope = await this.settings.getCustomerScope(client instanceof PrismaService ? undefined : client);
    const customer = await client.customer.findUnique({ where: { id: customerId } });
    if (!customer || !this.customers.customerUsableAt(customer, branchId, scope)) throw new NotFoundException('Customer not found');
    if (customer.isWalkIn) throw new BadRequestException('Receipts are for named customers; the walk-in customer owes nothing');
    return customer;
  }

  private async outstanding(client: Prisma.TransactionClient | PrismaService, customerId: string) {
    const bills = await client.saleInvoice.findMany({
      where: { customerId, status: { in: [InvoiceStatus.DRAFT, InvoiceStatus.PARTIALLY_SETTLED] } },
      select: { grandTotal: true, paidTotal: true, creditedTotal: true }
    });
    const opening = await client.customerOpeningBalance.findUnique({ where: { customerId }, select: { amount: true, paidTotal: true } });
    const openingDue = opening ? Math.max(0, toNumber(opening.amount) - toNumber(opening.paidTotal)) : 0;
    return round2(bills.reduce((sum, bill) => sum + dueOn(bill), 0) + openingDue);
  }

  async receive(session: SessionUser, branchId: string, customerId: string, input: CustomerReceiptInput) {
    if (isFallback()) throw new BadRequestException("Receipts can't be recorded while working offline; record it once the server is back.");
    const amount = round2(input.amount);
    if (!(amount > 0)) throw new BadRequestException('The amount must be more than 0');
    const atRegister = !!session.registerId && session.branchId === branchId;
    if (input.mode === 'CASH' && !atRegister) {
      throw new BadRequestException('Cash goes in a drawer: open a register at this branch to take it');
    }

    return this.prisma.$transaction(async (tx) => {
      const customer = await this.usableCustomer(tx, branchId, customerId);
      // One receipt per customer at a time, so two can't pay the same bill.
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
      if (atRegister) await assertRegisterOpen(tx, session);

      // The opening balance (paper khata) counts as the oldest bill; it can be picked by its id.
      const opening = await tx.customerOpeningBalance.findUnique({ where: { customerId } });
      const allPicked = input.invoiceIds ? [...new Set(input.invoiceIds)] : null;
      const picked = allPicked?.filter((id) => id !== opening?.id) ?? null;
      const bills = await tx.saleInvoice.findMany({
        where: picked
          ? { id: { in: picked } }
          : { customerId, status: { in: [InvoiceStatus.DRAFT, InvoiceStatus.PARTIALLY_SETTLED] } },
        select: { id: true, invoiceNo: true, customerId: true, status: true, grandTotal: true, paidTotal: true, creditedTotal: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
      });
      if (picked) {
        if (bills.length !== picked.length || bills.some((bill) => bill.customerId !== customerId)) {
          throw new BadRequestException(`Pick only ${customer.name}'s bills`);
        }
        const cancelled = bills.find((bill) => bill.status === InvoiceStatus.CANCELLED);
        if (cancelled) throw new BadRequestException(`${cancelled.invoiceNo} is cancelled`);
        bills.sort((a, b) => picked.indexOf(a.id) - picked.indexOf(b.id));
      }

      type Target = { invoiceNo: string; due: number; bill?: (typeof bills)[number]; openingId?: string };
      const targets: Target[] = bills.map((bill) => ({ invoiceNo: bill.invoiceNo, due: dueOn(bill), bill }));
      if (opening && (!allPicked || allPicked.includes(opening.id))) {
        const openingTarget = { invoiceNo: OPENING_BALANCE_LABEL, due: round2(toNumber(opening.amount) - toNumber(opening.paidTotal)), openingId: opening.id };
        if (allPicked) targets.splice(allPicked.indexOf(opening.id), 0, openingTarget);
        else targets.unshift(openingTarget);
      }
      let left = amount;
      const plan: Array<Target & { pay: number }> = [];
      for (const target of targets) {
        if (left <= 0) break;
        const pay = round2(Math.min(target.due, left));
        if (pay <= 0) continue;
        plan.push({ ...target, pay });
        left = round2(left - pay);
      }
      const advance = left;

      const author = await walletTxnAuthor(tx, session);
      const seq = await this.sequences.nextSequence(branchId, 'receipt', tx);
      const receipt = await tx.customerReceipt.create({
        data: {
          receiptNo: `${seq.prefix}-${seq.branchCode}-${String(seq.seq).padStart(6, '0')}`,
          branchId,
          customerId,
          amount,
          mode: input.mode,
          reference: input.reference?.trim() || null,
          note: input.note?.trim() || null,
          advance,
          registerSessionId: atRegister ? session.registerId : null,
          createdBy: author.createdBy,
          createdByName: author.createdByName
        }
      });

      for (const { bill, openingId, pay } of plan) {
        if (openingId) {
          await tx.customerOpeningBalance.update({ where: { id: openingId }, data: { paidTotal: { increment: pay } } });
          await tx.customerReceiptAllocation.create({ data: { receiptId: receipt.id, openingBalanceId: openingId, amount: pay } });
          continue;
        }
        if (!bill) continue;
        await tx.$queryRaw`SELECT id FROM "SaleInvoice" WHERE id = ${bill.id} FOR UPDATE`;
        const paidTotal = round2(toNumber(bill.paidTotal) + pay);
        const settled = round2(paidTotal + toNumber(bill.creditedTotal)) >= toNumber(bill.grandTotal);
        await tx.saleInvoice.update({
          where: { id: bill.id },
          data: { paidTotal, status: settled ? InvoiceStatus.SETTLED : InvoiceStatus.PARTIALLY_SETTLED }
        });
        await tx.customerReceiptAllocation.create({ data: { receiptId: receipt.id, invoiceId: bill.id, amount: pay } });
      }

      if (advance > 0) {
        const wallet = await tx.walletAccount.findUnique({ where: { customerId } });
        if (!wallet) throw new NotFoundException('Wallet not found');
        await tx.walletAccount.update({ where: { id: wallet.id }, data: { balance: { increment: advance } } });
        // No register or payment mode: the receipt itself is what the register counts.
        await tx.walletTxn.create({
          data: { walletAccountId: wallet.id, type: WalletTxnType.TOPUP, amount: advance, referenceType: 'CUSTOMER_RECEIPT', referenceId: receipt.id, ...author }
        });
      }

      const paidBills = plan.map((p) => p.invoiceNo).join(', ');
      await this.audit.record(
        session,
        {
          action: 'CUSTOMER_RECEIPT',
          entityType: 'Customer',
          entityId: customerId,
          branchId,
          summary: `Received ${amount.toFixed(2)} from ${customer.name} by ${modeLabel(input.mode)} (${receipt.receiptNo})${paidBills ? `, paying ${paidBills}` : ''}${advance > 0 ? `; ${advance.toFixed(2)} kept as advance` : ''}`,
          details: { receiptId: receipt.id, receiptNo: receipt.receiptNo, amount, mode: input.mode, advance, allocations: plan.map((p) => ({ invoiceNo: p.invoiceNo, amount: p.pay })) }
        },
        tx
      );

      const saved = await tx.customerReceipt.findUniqueOrThrow({ where: { id: receipt.id }, include: receiptInclude });
      return receiptView(saved, await this.outstanding(tx, customerId));
    });
  }

  async list(branchId: string, customerId: string) {
    await this.usableCustomer(this.prisma, branchId, customerId);
    const receipts = await this.prisma.customerReceipt.findMany({ where: { customerId }, include: receiptInclude, orderBy: { createdAt: 'desc' } });
    return receipts.map((receipt) => receiptView(receipt));
  }

  /**
   * Admins: undoes a receipt entered by mistake. Its bills owe again and its advance leaves the
   * wallet. Refused when a bill it paid has had a refund since (that money was handed back), when
   * the advance has been spent, or, for cash, once its register is closed.
   */
  async cancel(session: SessionUser, branchId: string, customerId: string, receiptId: string, reason: string) {
    if (session.role !== UserRole.ADMIN) throw new ForbiddenException('Only admins cancel receipts');
    if (isFallback()) throw new BadRequestException("Receipts can't be cancelled while working offline");
    return this.prisma.$transaction(async (tx) => {
      const customer = await this.usableCustomer(tx, branchId, customerId);
      await tx.$queryRaw`SELECT id FROM "CustomerReceipt" WHERE id = ${receiptId} FOR UPDATE`;
      const receipt = await tx.customerReceipt.findUnique({ where: { id: receiptId }, include: { ...receiptInclude, registerSession: { select: { closedAt: true } } } });
      if (!receipt || receipt.customerId !== customerId) throw new NotFoundException('Receipt not found');
      if (receipt.cancelledAt) throw new BadRequestException(`${receipt.receiptNo} is already cancelled`);
      if (receipt.mode === 'CASH' && receipt.registerSession?.closedAt) {
        throw new BadRequestException(`${receipt.receiptNo} was cash in a register that has been closed; record the correction as cash out instead`);
      }

      for (const allocation of receipt.allocations) {
        if (allocation.openingBalanceId) {
          await tx.customerOpeningBalance.update({ where: { id: allocation.openingBalanceId }, data: { paidTotal: { decrement: allocation.amount } } });
          continue;
        }
        if (!allocation.invoiceId) continue;
        await tx.$queryRaw`SELECT id FROM "SaleInvoice" WHERE id = ${allocation.invoiceId} FOR UPDATE`;
        const bill = await tx.saleInvoice.findUniqueOrThrow({
          where: { id: allocation.invoiceId },
          select: { invoiceNo: true, grandTotal: true, paidTotal: true, creditedTotal: true, returns: { where: { createdAt: { gt: receipt.createdAt } }, select: { refundAmount: true } } }
        });
        if (bill.returns.some((ret) => toNumber(ret.refundAmount) > 0)) {
          throw new BadRequestException(`${bill.invoiceNo} has had a refund since this receipt, so it can't be cancelled`);
        }
        const paidTotal = round2(toNumber(bill.paidTotal) - toNumber(allocation.amount));
        if (paidTotal < -0.005) throw new BadRequestException(`${bill.invoiceNo} would be paid less than nothing`);
        const settled = round2(paidTotal + toNumber(bill.creditedTotal)) >= toNumber(bill.grandTotal);
        await tx.saleInvoice.update({
          where: { id: allocation.invoiceId },
          data: { paidTotal: Math.max(0, paidTotal), status: settled ? InvoiceStatus.SETTLED : paidTotal > 0 ? InvoiceStatus.PARTIALLY_SETTLED : InvoiceStatus.DRAFT }
        });
      }

      const advance = toNumber(receipt.advance);
      const author = await walletTxnAuthor(tx, session);
      if (advance > 0) {
        const wallet = await tx.walletAccount.findUnique({ where: { customerId } });
        const taken = wallet
          ? await tx.walletAccount.updateMany({ where: { id: wallet.id, balance: { gte: advance } }, data: { balance: { decrement: advance } } })
          : { count: 0 };
        if (!wallet || taken.count === 0) {
          throw new BadRequestException(`The ${advance.toFixed(2)} kept as advance has been spent from the wallet, so ${receipt.receiptNo} can't be cancelled`);
        }
        await tx.walletTxn.create({
          data: { walletAccountId: wallet.id, type: WalletTxnType.ADJUSTMENT, amount: -advance, referenceType: 'CUSTOMER_RECEIPT', referenceId: receipt.id, reason: `Receipt ${receipt.receiptNo} cancelled`, ...author }
        });
      }

      await tx.customerReceipt.update({
        where: { id: receipt.id },
        data: { cancelledAt: new Date(), cancelledBy: author.createdBy, cancelledByName: author.createdByName, cancelReason: reason.trim() }
      });
      await this.audit.record(
        session,
        {
          action: 'CUSTOMER_RECEIPT_CANCELLED',
          entityType: 'Customer',
          entityId: customerId,
          branchId,
          summary: `Cancelled receipt ${receipt.receiptNo} (${toNumber(receipt.amount).toFixed(2)}) from ${customer.name}: ${reason.trim()}`,
          details: { receiptId: receipt.id, receiptNo: receipt.receiptNo, amount: toNumber(receipt.amount), reason: reason.trim() }
        },
        tx
      );
      const saved = await tx.customerReceipt.findUniqueOrThrow({ where: { id: receipt.id }, include: receiptInclude });
      return receiptView(saved, await this.outstanding(tx, customerId));
    });
  }
}

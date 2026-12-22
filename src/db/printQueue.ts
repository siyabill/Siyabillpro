import { logger } from '../utils/logger';
import { localDb } from './client';
import { DBPrintJob, DBBill, DBKdsOrder } from './types';

const printedIdsCache = new Set<string>();
const MAX_PRINTED_CACHE = 500;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const markPrinted = (id: string) => {
  if (!id) return;
  if (printedIdsCache.size >= MAX_PRINTED_CACHE) {
    const first = printedIdsCache.values().next().value;
    if (first) printedIdsCache.delete(first);
  }
  printedIdsCache.add(id);
};

export async function enqueuePrintJob(type: 'bills' | 'kds_orders', record: any) {
  try {
    if (type === 'bills') {
      if (record?.data?.shouldPrint === false || String(record?.id).endsWith('-nocp')) {
        logger.log('[PrintQueue] Skipping enqueue for bill saved without print:', record?.billNumber);
        return;
      }
    }
    const id = record.id || crypto.randomUUID();
    if (printedIdsCache.has(`${type}:${id}`)) {
      return;
    }
    const job: DBPrintJob = {
      id,
      type,
      status: 'pending',
      timestamp: Date.now(),
      record,
      attempts: 0
    };
    await localDb.table('print_queue').put(job);
    logger.log(`[PrintQueue] Enqueued print job for ${type}:`, record.billNumber || record.kotNumber || record.id);
  } catch (err) {
    logger.error('[PrintQueue] Failed to enqueue print job:', err);
  }
}

let isProcessingQueue = false;

export async function processPrintQueue() {
  if (isProcessingQueue) return;
  if (!('serial' in navigator)) return;

  isProcessingQueue = true;
  try {
    const queueTable = localDb.table('print_queue');

    // Recover any stale 'processing' jobs left behind by a crash/restart
    const stuckProcessing = await queueTable.where('status').equals('processing').toArray();
    for (const job of stuckProcessing) {
      await queueTable.update(job.id, { status: 'pending' });
    }

    // Prune old failed jobs (> 7 days) so IndexedDB does not grow unbounded
    const oldFailed = await queueTable.where('status').equals('failed').toArray();
    const cutoff = Date.now() - SEVEN_DAYS_MS;
    for (const f of oldFailed) {
      if ((f.timestamp || 0) < cutoff) {
        await queueTable.delete(f.id);
      }
    }

    const pendingJobs = await queueTable.where('status').equals('pending').sortBy('timestamp');

    if (pendingJobs.length === 0) {
      return;
    }

    const { ThermalPrinter } = await import('../printer');
    const profile = await localDb.table('restaurant_profile').get('global');
    const sys = await localDb.table('restaurant_settings').get('global');
    const settings = { ...(profile || {}), ...(sys || {}) };
    const printerMode = settings?.printerMode || 'single';

    let hasAnyConnection = false;
    if (printerMode === 'multiple') {
      hasAnyConnection = !!(ThermalPrinter.isReceiptConnected || ThermalPrinter.isKOTConnected || ThermalPrinter.isBarConnected);
    } else {
      hasAnyConnection = !!(ThermalPrinter.isConnected || ThermalPrinter.isReceiptConnected || ThermalPrinter.isKOTConnected);
    }

    if (!hasAnyConnection) {
      logger.log('[PrintQueue] Checking/reconnecting printer...');
      await ThermalPrinter.autoConnect();
    }

    const isReceiptConnected = printerMode === 'multiple'
      ? ThermalPrinter.isReceiptConnected
      : (ThermalPrinter.isConnected || ThermalPrinter.isReceiptConnected);
    const isKOTConnected = printerMode === 'multiple'
      ? (ThermalPrinter.isKOTConnected || ThermalPrinter.isBarConnected)
      : (ThermalPrinter.isConnected || ThermalPrinter.isKOTConnected);

    for (const job of pendingJobs) {
      const isTargetConnected = job.type === 'bills' ? isReceiptConnected : isKOTConnected;
      if (!isTargetConnected) {
        // Use continue instead of break so an offline receipt printer does not block KOT jobs (and vice versa)
        logger.warn(`[PrintQueue] Printer for ${job.type} is offline. Skipping job ${job.id}.`);
        continue;
      }

      const dedupKey = `${job.type}:${job.id}`;
      if (printedIdsCache.has(dedupKey)) {
        await queueTable.delete(job.id);
        continue;
      }

      logger.log(`[PrintQueue] Retrying print job ${job.id} of type ${job.type}`);
      await queueTable.update(job.id, { status: 'processing' });

      try {
        if (job.type === 'bills') {
          const b = job.record;
          await ThermalPrinter.printReceipt(
            b.tableId,
            b.items,
            b.subtotal,
            b.tax,
            b.total,
            b.paymentMethod,
            b.billNumber || 0,
            settings,
            b.discount || 0,
            b.customerName || '',
            b.customerPhone || '',
            b.timestamp,
            {
              type: b.discountType ?? b.data?.discountType,
              rate: b.discountRate ?? b.data?.discountRate,
              reason: b.discountReason ?? b.data?.discountReason
            }
          );
        } else if (job.type === 'kds_orders') {
          const k = job.record;
          await ThermalPrinter.printKOT(
            k.tableOrType,
            k.items,
            k.kotNumber
          );
        }

        markPrinted(dedupKey);
        await queueTable.delete(job.id);
        logger.log(`[PrintQueue] Successfully printed queued job ${job.id}`);
      } catch (printErr) {
        const attempts = (job.attempts || 0) + 1;
        logger.error(`[PrintQueue] Failed to print queued job ${job.id} on attempt ${attempts}:`, printErr);
        if (attempts >= 5) {
          await queueTable.update(job.id, { status: 'failed', attempts });
          logger.warn(`[PrintQueue] Job ${job.id} exceeded maximum retries and has been marked as failed.`);
        } else {
          await queueTable.update(job.id, { status: 'pending', attempts });
        }
      }
    }
  } catch (err) {
    logger.error('[PrintQueue] Error processing print queue:', err);
  } finally {
    isProcessingQueue = false;
  }
}

let printQueueInterval: ReturnType<typeof setInterval> | null = null;

export const startPrintQueueProcessor = () => {
  if (printQueueInterval) return;
  if (!(window as any).electronAPI) return;

  printQueueInterval = setInterval(() => {
    processPrintQueue();
  }, 15000);
  logger.log('[PrintQueue] Processor started (15s interval)');
  processPrintQueue();
};

export const stopPrintQueueProcessor = () => {
  if (printQueueInterval) {
    clearInterval(printQueueInterval);
    printQueueInterval = null;
    logger.log('[PrintQueue] Processor stopped');
  }
};

export async function handleCloudAutoPrint(table: string, record: any) {
  try {
    const dedupKey = `${table}:${record?.id}`;
    if (printedIdsCache.has(dedupKey)) return;

    const { ThermalPrinter } = await import('../printer');
    const profile = await localDb.table('restaurant_profile').get('global');
    const sys = await localDb.table('restaurant_settings').get('global');
    const settings = { ...(profile || {}), ...(sys || {}) };

    if (table === 'bills') {
      const b = record as DBBill;
      if (b?.data?.shouldPrint === false || String(b?.id).endsWith('-nocp')) {
        logger.log('[CloudPrint] Skipping bill print because shouldPrint is false or has -nocp:', b.billNumber);
        return;
      }
      // Allow up to 5 minutes difference to accommodate minor cross-device clock skew
      const timeDiff = Math.abs(Date.now() - b.timestamp);
      if (timeDiff > 300000) {
        logger.log('[CloudPrint] Skipping old bill print:', b.billNumber, 'Time diff:', timeDiff);
        return;
      }

      logger.log('[CloudPrint] Auto-printing bill from cloud:', b.billNumber);
      if (!ThermalPrinter.isConnected && !ThermalPrinter.isReceiptConnected) {
        await ThermalPrinter.autoConnect();
      }

      const printerMode = settings?.printerMode || 'single';
      const activePort = printerMode === 'multiple' ? ThermalPrinter.isReceiptConnected : (ThermalPrinter.isConnected || ThermalPrinter.isReceiptConnected);

      if (activePort) {
        try {
          await ThermalPrinter.printReceipt(
            b.tableId,
            b.items,
            b.subtotal,
            b.tax,
            b.total,
            b.paymentMethod,
            b.billNumber || 0,
            settings,
            b.discount || 0,
            b.customerName || '',
            b.customerPhone || '',
            b.timestamp,
            {
              type: b.discountType ?? b.data?.discountType,
              rate: b.discountRate ?? b.data?.discountRate,
              reason: b.discountReason ?? b.data?.discountReason
            }
          );
          markPrinted(dedupKey);
          logger.log('[CloudPrint] Bill printed successfully:', b.billNumber);
        } catch (printErr) {
          logger.error('[CloudPrint] Failed to print receipt:', printErr);
          await enqueuePrintJob('bills', b);
        }
      } else {
        logger.warn('[CloudPrint] Printer not connected on desktop PC for bill:', b.billNumber);
        await enqueuePrintJob('bills', b);
      }
    } else if (table === 'kds_orders') {
      const k = record as DBKdsOrder;
      const timeDiff = Math.abs(Date.now() - k.timestamp);
      if (timeDiff > 300000) {
        logger.log('[CloudPrint] Skipping old KOT print:', k.kotNumber, 'Time diff:', timeDiff);
        return;
      }

      logger.log('[CloudPrint] Auto-printing KOT from cloud:', k.kotNumber);
      if (!ThermalPrinter.isConnected && !ThermalPrinter.isKOTConnected) {
        await ThermalPrinter.autoConnect();
      }

      const printerMode = settings?.printerMode || 'single';
      const activePort = printerMode === 'multiple' ? (ThermalPrinter.isKOTConnected || ThermalPrinter.isBarConnected) : (ThermalPrinter.isConnected || ThermalPrinter.isKOTConnected);

      if (activePort) {
        try {
          await ThermalPrinter.printKOT(
            k.tableOrType,
            k.items,
            k.kotNumber
          );
          markPrinted(dedupKey);
          logger.log('[CloudPrint] KOT printed successfully:', k.kotNumber);
        } catch (printErr) {
          logger.error('[CloudPrint] Failed to print KOT:', printErr);
          await enqueuePrintJob('kds_orders', k);
        }
      } else {
        logger.warn('[CloudPrint] Printer not connected on desktop PC for KOT:', k.kotNumber);
        await enqueuePrintJob('kds_orders', k);
      }
    }
  } catch (err) {
    logger.error('[CloudPrint] Failed to auto-print:', err);
  }
}

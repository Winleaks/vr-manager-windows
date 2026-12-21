import { api } from '../shared/api';

// Read SQLite again: an imported order can be older than a manual correction.
export function prepareInvoiceDocument(invoiceId: number, uploadCloud?: false): Promise<Uint8Array>;
export function prepareInvoiceDocument(invoiceId: number, uploadCloud: boolean): Promise<Uint8Array | boolean>;
export async function prepareInvoiceDocument(invoiceId: number, uploadCloud = false) {
  const [invoice, sharedSettings] = await Promise.all([
    api.billing.getInvoice(invoiceId), api.billing.getSettings(),
  ]);
  if (invoice.status === 'cancelled') throw new Error('Factura este anulată.');
  if (!invoice.issuer_settings) throw new Error('Snapshotul emitentului facturii lipsește.');
  const { generateInvoicePDF } = await import('./pdfGenerator');
  const buffer = generateInvoicePDF(
    { ...invoice.issuer_settings, invoiceLogo: sharedSettings.invoiceLogo },
    {
      invoiceNumber: invoice.invoice_number, invoiceDate: invoice.invoice_date,
      dueDate: invoice.due_date,
      client: {
        name: invoice.company_name || invoice.client_name || invoice.store_name,
        cui: invoice.company_cui, regCom: invoice.company_reg_com,
        address: invoice.company_address || invoice.store_address,
      },
      store: { name: invoice.store_name, address: invoice.store_address, postcode: invoice.store_postcode, phone: invoice.store_phone },
      items: invoice.items, totalAmount: invoice.total_amount, vatRatePercent: invoice.vat_rate_percent,
      vatNetAmount: invoice.vat_net_amount, vatAmount: invoice.vat_amount, accountOutstanding: invoice.accountOutstanding,
    },
  );
  const local = await api.system.savePdfAuto({ invoiceId, buffer });
  if (!local.success) throw new Error(local.error || 'PDF-ul nu a putut fi salvat local.');
  if (uploadCloud && (await api.system.getDeviceRole()).role === 'writer') {
    const cloud = await api.system.uploadPdfToCloud(invoiceId);
    if (!cloud.success) throw new Error(cloud.error || 'Salvat local — nesincronizat în Drive. Reîncercarea rămâne în așteptare.');
    return true;
  }
  if (uploadCloud) return true;
  return buffer;
}

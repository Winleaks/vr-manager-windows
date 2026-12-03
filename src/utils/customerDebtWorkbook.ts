import ExcelJS from 'exceljs';
import type { CustomerDebtReport } from '../shared/customerDebt';

const excelDate = (iso: string) => new Date(iso + 'T00:00:00Z');

export async function customerDebtWorkbook(report: CustomerDebtReport) {
  const book = new ExcelJS.Workbook();
  const summary = book.addWorksheet('Sumar clienți');
  const details = book.addWorksheet('Facturi de achitat');
  const moneyFormat = '#,##0.00';
  for (const sheet of [summary, details]) {
    sheet.addRow(['Emitent', report.issuerName]);
    sheet.addRow(['Facturi emise de la', excelDate(report.from)]);
    sheet.addRow(['Până la', excelDate(report.to)]);
    sheet.addRow(['Sold calculat la', excelDate(report.balanceDate)]);
    for (const row of [2, 3, 4]) sheet.getCell(row, 2).numFmt = 'dd/mm/yyyy';
    sheet.views = [{ state: 'frozen', ySplit: 6 }];
  }
  summary.columns = [38, 32, 23].map(width => ({ width }));
  details.columns = [38, 32, 20, 17, 17, 22, 22].map(width => ({ width }));
  summary.getRow(6).values = ['Client', 'Facturi de achitat', 'De achitat (£)'];
  details.getRow(6).values = ['Client', 'Magazin', 'Nr. factură', 'Data emiterii', 'Scadență', 'Valoare factură (£)', 'De achitat (£)'];
  summary.getRow(6).font = details.getRow(6).font = { bold: true };

  const companies = new Map<number, { name: string; count: number; pence: number }>();
  let totalPence = 0;
  for (const doc of report.invoices) {
    const row = details.addRow([doc.customer, doc.store, doc.reference, excelDate(doc.issued),
      doc.due ? excelDate(doc.due) : null, doc.gross, doc.outstanding]);
    row.getCell(4).numFmt = row.getCell(5).numFmt = 'dd/mm/yyyy';
    row.getCell(6).numFmt = row.getCell(7).numFmt = moneyFormat;
    const company = companies.get(doc.companyId) ?? { name: doc.customer, count: 0, pence: 0 };
    const pence = Math.round(doc.outstanding * 100);
    company.count++;
    company.pence += pence;
    companies.set(doc.companyId, company);
    totalPence += pence;
  }
  for (const company of [...companies.values()].sort((a, b) => b.pence - a.pence || a.name.localeCompare(b.name, 'ro'))) {
    summary.addRow([company.name, company.count, company.pence / 100]).getCell(3).numFmt = moneyFormat;
  }
  summary.autoFilter = 'A6:C' + summary.rowCount;
  details.autoFilter = 'A6:G' + details.rowCount;
  const total = summary.addRow(['Total general', report.invoices.length, totalPence / 100]);
  total.font = { bold: true };
  total.getCell(3).numFmt = moneyFormat;
  return new Uint8Array(await book.xlsx.writeBuffer());
}

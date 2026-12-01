import ExcelJS from 'exceljs';
import type { SalesDayBook } from '../shared/salesDayBook';

const excelDate = (date: string) => new Date(date + 'T00:00:00Z');

export async function salesDayBookWorkbook(report: SalesDayBook) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sales Day Book');
  sheet.columns = [22, 36, 16, 16, 18, 16, 18].map(width => ({ width }));
  sheet.addRow(['Client:', report.issuerName]);
  sheet.addRow(['VAT QE:', excelDate(report.periodEnd)]);
  sheet.getCell('B2').numFmt = '[$-809]dd mmmm yyyy';
  sheet.getRow(4).values = ['Subject:', 'Sales Day Book'];
  for (const row of [1, 2, 4]) sheet.getCell(row, 1).font = { bold: true };
  const header = sheet.getRow(7);
  header.values = ['INVOICE#', 'CUSTOMER', 'DATE', 'due date', 'Gross TOTAL', 'VAT(£)', 'Net TOTAL'];
  header.font = { bold: true };
  for (const row of report.rows) {
    const line = sheet.addRow([row.reference, row.customer, excelDate(row.issued),
      row.due ? excelDate(row.due) : null, row.gross, row.vat, row.net]);
    line.getCell(3).numFmt = line.getCell(4).numFmt = 'dd/mm/yyyy';
    for (const column of [5, 6, 7]) line.getCell(column).numFmt = '#,##0.00';
  }
  sheet.autoFilter = 'A7:G' + sheet.rowCount;
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

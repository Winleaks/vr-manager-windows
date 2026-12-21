// ExcelJS ships a browser bundle without legacy polyfills. Load this local asset
// only on Excel export. Electron main and Node tests use the regular Node entry.
import url from 'exceljs/dist/exceljs.bare.min.js?url';

await import(/* @vite-ignore */ url);
const excel = (window as Window & { ExcelJS?: typeof import('exceljs') }).ExcelJS;
if (!excel?.Workbook) throw new Error('Biblioteca de export Excel nu a putut fi încărcată.');
export default excel;

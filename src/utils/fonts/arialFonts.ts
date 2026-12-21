import type { jsPDF } from 'jspdf';
import { arialNormalBase64, arialBoldBase64 } from './fontData.mts';

export function fixRomanianDiacritics(str: string): string {
  if (!str) return '';
  return str
    .replace(/ş/g, 'ș')
    .replace(/Ş/g, 'Ș')
    .replace(/ţ/g, 'ț')
    .replace(/Ţ/g, 'Ț');
}

export function registerFonts(doc: jsPDF) {
  try {
    doc.addFileToVFS('Arial-Regular.ttf', arialNormalBase64);
    doc.addFont('Arial-Regular.ttf', 'Arial', 'normal');

    doc.addFileToVFS('Arial-Bold.ttf', arialBoldBase64);
    doc.addFont('Arial-Bold.ttf', 'Arial', 'bold');

    doc.setFont('Arial', 'normal');
  } catch (e) {
    console.warn('Eroare la inregistrarea fontului Arial:', e);
  }
}

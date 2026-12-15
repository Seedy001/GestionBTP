import { formatDate, formatTime } from '@chantier/shared';
import ExcelJS from 'exceljs';
import type { TableDocument } from './table';

/**
 * Rendu Excel d'un document tabulaire : en-tête de l'entreprise, puis un vrai tableau
 * (nombres en nombres, montants au format FCFA) que le comptable peut retravailler.
 */
export async function renderXlsx(doc: TableDocument): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ChantierFacile';
  workbook.created = doc.generatedAt;
  const sheet = workbook.addWorksheet(doc.sheetName.slice(0, 31), {
    pageSetup: {
      paperSize: 9, // A4
      orientation: doc.landscape ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const header = [
    doc.header.companyName,
    doc.header.ninea ? `NINEA : ${doc.header.ninea}` : null,
    doc.header.address,
    doc.header.phone ? `Tél. : ${doc.header.phone}` : null,
  ].filter((v): v is string => !!v);
  header.forEach((line, index) => {
    const row = sheet.addRow([line]);
    if (index === 0) row.font = { bold: true, size: 13 };
  });
  sheet.addRow([]);
  sheet.addRow([doc.title]).font = { bold: true, size: 12 };
  for (const line of doc.subtitle) sheet.addRow([line]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(doc.columns.map((c) => c.label));
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } };
    cell.alignment = { wrapText: true, vertical: 'middle' };
  });
  const firstDataRow = headerRow.number + 1;

  for (const values of doc.rows) sheet.addRow(values);
  if (doc.total) sheet.addRow(doc.total).font = { bold: true };

  doc.columns.forEach((column, index) => {
    const excelColumn = sheet.getColumn(index + 1);
    excelColumn.width = Math.max(6, Math.min(40, column.width * 4));
    if (column.kind === 'fcfa') excelColumn.numFmt = '#,##0" FCFA"';
    if (column.kind === 'number') excelColumn.numFmt = '0.##';
  });
  // Les lignes d'en-tête (texte long) ne doivent pas prendre le format des colonnes.
  for (let r = 1; r < firstDataRow; r += 1) {
    sheet.getRow(r).eachCell((cell) => {
      cell.numFmt = 'General';
    });
  }
  sheet.views = [{ state: 'frozen', ySplit: headerRow.number }];

  sheet.addRow([]);
  for (const note of doc.notes) sheet.addRow([note]);
  sheet.addRow([
    `Édité le ${formatDate(doc.generatedAt)} à ${formatTime(doc.generatedAt)} avec ChantierFacile`,
  ]).font = { italic: true, color: { argb: 'FF555555' } };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

import { formatDate, formatFcfa, formatTime } from '@chantier/shared';
import PDFDocument from 'pdfkit';
import { type Cell, type Column, type TableDocument, formatQuantity } from './table';

/**
 * Rendu PDF (A4) d'un document tabulaire, avec les polices standard (Helvetica) :
 * aucun fichier de police à embarquer, un PDF léger à envoyer sur WhatsApp.
 */

const MARGIN = 36;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';

/** Caractères ajoutés par l'encodage WinAnsi des polices standard, au-delà de Latin-1. */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/**
 * Rend un texte affichable par les polices standard : espaces fines insécables → insécables,
 * lettres hors de l'encodage → sans accent, sinon « ? ».
 */
export function toWinAnsi(text: string): string {
  let out = '';
  for (const char of text.replace(/[\u202f\u2007]/g, '\u00a0')) {
    const code = char.codePointAt(0)!;
    if ((code < 0x80 || (code >= 0xa0 && code <= 0xff)) && code !== 0x7f) out += char;
    else if (WIN_ANSI_EXTRA.has(char)) out += char;
    else if (code < 0x20) out += ' ';
    else {
      const stripped = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      out += stripped.length > 0 && stripped.codePointAt(0)! <= 0xff ? stripped : '?';
    }
  }
  return out;
}

function cellText(value: Cell, column: Column): string {
  if (value === null || value === '') return '';
  if (typeof value === 'number') {
    if (column.kind === 'fcfa') return formatFcfa(value);
    return formatQuantity(value);
  }
  return value;
}

function decodeLogo(dataUrl: string | null): Buffer | null {
  if (!dataUrl) return null;
  const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl);
  return match ? Buffer.from(match[2]!, 'base64') : null;
}

export function renderPdf(doc: TableDocument): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    layout: doc.landscape ? 'landscape' : 'portrait',
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: toWinAnsi(doc.title), Author: toWinAnsi(doc.header.companyName) },
  });
  const chunks: Buffer[] = [];
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  const pageWidth = pdf.page.width - MARGIN * 2;
  const bottom = () => pdf.page.height - MARGIN - 18;
  const text = (value: string) => toWinAnsi(value);

  // --- En-tête de l'entreprise -------------------------------------------------------------
  let y = MARGIN;
  let textLeft = MARGIN;
  const logo = decodeLogo(doc.header.logoDataUrl);
  if (logo) {
    try {
      pdf.image(logo, MARGIN, y, { fit: [64, 64] });
      textLeft = MARGIN + 76;
    } catch {
      // Image illisible : l'en-tête reste sans logo plutôt que de faire échouer l'export.
    }
  }
  pdf
    .font(BOLD)
    .fontSize(14)
    .text(text(doc.header.companyName), textLeft, y, {
      width: pageWidth - (textLeft - MARGIN),
    });
  const details = [
    doc.header.ninea ? `NINEA : ${doc.header.ninea}` : null,
    doc.header.address,
    doc.header.phone ? `Tél. : ${doc.header.phone}` : null,
  ].filter((v): v is string => !!v);
  pdf.font(FONT).fontSize(9);
  for (const line of details) pdf.text(text(line), textLeft, pdf.y, { width: pageWidth - 76 });
  y = Math.max(pdf.y, logo ? MARGIN + 66 : pdf.y) + 12;

  // --- Titre ----------------------------------------------------------------------------------
  pdf.font(BOLD).fontSize(13).text(text(doc.title), MARGIN, y, { width: pageWidth });
  pdf.font(FONT).fontSize(10);
  for (const line of doc.subtitle) pdf.text(text(line), MARGIN, pdf.y, { width: pageWidth });
  y = pdf.y + 10;

  // --- Paragraphes (journal de chantier) -------------------------------------------------------
  const ensureRoom = (height: number) => {
    if (y + height > bottom()) {
      pdf.addPage();
      y = MARGIN;
    }
  };
  for (const section of doc.sections ?? []) {
    const body = text(section.text || '—');
    ensureRoom(14 + pdf.font(FONT).fontSize(9.5).heightOfString(body, { width: pageWidth }));
    pdf.font(BOLD).fontSize(10.5).text(text(section.title), MARGIN, y, { width: pageWidth });
    pdf
      .font(FONT)
      .fontSize(9.5)
      .text(body, MARGIN, pdf.y + 2, { width: pageWidth });
    y = pdf.y + 8;
  }
  if (doc.tableTitle) {
    ensureRoom(40);
    pdf.font(BOLD).fontSize(10.5).text(text(doc.tableTitle), MARGIN, y, { width: pageWidth });
    y = pdf.y + 4;
  }

  // --- Tableau --------------------------------------------------------------------------------
  const totalWidth = doc.columns.reduce((sum, c) => sum + c.width, 0);
  const widths = doc.columns.map((c) => (c.width / totalWidth) * pageWidth);
  const fontSize = doc.columns.length > 20 ? 6.5 : doc.columns.length > 10 ? 8 : 9;
  const rowHeight = fontSize + 8;

  const drawRow = (cells: string[], options: { bold?: boolean; fill?: string }) => {
    if (options.fill) {
      pdf.rect(MARGIN, y, pageWidth, rowHeight).fill(options.fill);
      pdf.fillColor('black');
    }
    pdf.font(options.bold ? BOLD : FONT).fontSize(fontSize);
    let x = MARGIN;
    cells.forEach((value, index) => {
      const column = doc.columns[index]!;
      const align = column.kind && column.kind !== 'text' ? 'right' : index > 1 ? 'center' : 'left';
      pdf.text(text(value), x + 2, y + 4, {
        width: widths[index]! - 4,
        height: rowHeight - 4,
        align,
        lineBreak: false,
        ellipsis: true,
      });
      x += widths[index]!;
    });
    pdf
      .moveTo(MARGIN, y + rowHeight)
      .lineTo(MARGIN + pageWidth, y + rowHeight)
      .lineWidth(0.5)
      .strokeColor('#999999')
      .stroke();
    y += rowHeight;
  };

  const headerCells = doc.columns.map((c) => c.label);
  const drawHeader = () => drawRow(headerCells, { bold: true, fill: '#e6e6e6' });

  drawHeader();
  doc.rows.forEach((row, index) => {
    if (y + rowHeight > bottom()) {
      pdf.addPage();
      y = MARGIN;
      drawHeader();
    }
    drawRow(
      row.map((value, i) => cellText(value, doc.columns[i]!)),
      { fill: index % 2 === 1 ? '#f5f5f5' : undefined },
    );
  });
  if (doc.total) {
    if (y + rowHeight > bottom()) {
      pdf.addPage();
      y = MARGIN;
    }
    drawRow(
      doc.total.map((value, i) => cellText(value, doc.columns[i]!)),
      { bold: true, fill: '#e6e6e6' },
    );
  }

  // --- Notes et signatures ---------------------------------------------------------------------
  y += 10;
  pdf.font(FONT).fontSize(8.5);
  for (const note of doc.notes) {
    const height = pdf.heightOfString(text(note), { width: pageWidth });
    if (y + height > bottom()) {
      pdf.addPage();
      y = MARGIN;
    }
    pdf.text(text(note), MARGIN, y, { width: pageWidth });
    y = pdf.y + 2;
  }
  // --- Photos en vignettes, trois par ligne --------------------------------------------------------
  if (doc.images && doc.images.length > 0) {
    const perRow = 3;
    const gap = 10;
    const cell = (pageWidth - gap * (perRow - 1)) / perRow;
    const imageHeight = cell * 0.75;
    y += 8;
    ensureRoom(16 + imageHeight + 24);
    pdf.font(BOLD).fontSize(10.5).text('Photos', MARGIN, y, { width: pageWidth });
    y = pdf.y + 4;
    doc.images.forEach((image, index) => {
      const column = index % perRow;
      if (column === 0 && index > 0) y += imageHeight + 24;
      if (column === 0) ensureRoom(imageHeight + 24);
      const x = MARGIN + column * (cell + gap);
      try {
        pdf.image(image.data, x, y, {
          fit: [cell, imageHeight],
          align: 'center',
          valign: 'center',
        });
      } catch {
        // Fichier illisible : un cadre vide plutôt qu'un export en échec.
        pdf.rect(x, y, cell, imageHeight).lineWidth(0.5).strokeColor('#999999').stroke();
      }
      pdf
        .font(FONT)
        .fontSize(7.5)
        .fillColor('#333333')
        .text(text(image.caption), x, y + imageHeight + 3, {
          width: cell,
          height: 18,
          ellipsis: true,
        });
      pdf.fillColor('black');
    });
    y += imageHeight + 28;
  }

  if (doc.signatures && doc.signatures.length > 0) {
    if (y + 70 > bottom()) {
      pdf.addPage();
      y = MARGIN;
    }
    y += 14;
    const slot = pageWidth / doc.signatures.length;
    pdf.font(BOLD).fontSize(9);
    doc.signatures.forEach((label, index) => {
      pdf.text(text(label), MARGIN + index * slot, y, { width: slot - 12 });
    });
  }

  // --- Pied de page : date de production et numéro de page --------------------------------------
  const range = pdf.bufferedPageRange();
  const footer = `Édité le ${formatDate(doc.generatedAt)} à ${formatTime(doc.generatedAt)} avec ChantierFacile`;
  for (let i = range.start; i < range.start + range.count; i += 1) {
    pdf.switchToPage(i);
    const footerY = pdf.page.height - MARGIN - 10;
    pdf.font(FONT).fontSize(7.5).fillColor('#555555');
    pdf.text(text(footer), MARGIN, footerY, { width: pageWidth / 2, lineBreak: false });
    pdf.text(`Page ${i + 1} / ${range.count}`, MARGIN + pageWidth / 2, footerY, {
      width: pageWidth / 2,
      align: 'right',
      lineBreak: false,
    });
    pdf.fillColor('black');
  }

  pdf.end();
  return done;
}

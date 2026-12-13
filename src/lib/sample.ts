/** A small two-page PDF with real text, a table and a rule, made on this device: lets anyone try a tool without their own file. */
export async function samplePdf(name = 'sample-letter.pdf'): Promise<File> {
  const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle('Sample letter');
  const [regular, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  const ink = rgb(0.08, 0.09, 0.11), grey = rgb(0.42, 0.45, 0.43);

  const p1 = doc.addPage([595, 842]);
  let y = 770;
  const line = (page: typeof p1, text: string, x = 64, size = 11, font = regular, color = ink) => { page.drawText(text, { x, y, size, font, color }); y -= size * 1.6; };
  line(p1, 'Harbour Street Studio', 64, 18, bold);
  line(p1, '12 Harbour Street, Sampletown 400 001', 64, 10, regular, grey);
  y -= 18;
  line(p1, 'Invoice 2026-014', 64, 13, bold);
  line(p1, 'Date: 1 December 2026', 64, 11, regular, grey);
  y -= 12;
  line(p1, 'Dear customer,');
  y -= 4;
  for (const t of [
    'Thank you for your order. This sample shows how the tools work on a document',
    'with ordinary text: click a word in Edit PDF to change it, add a signature, or',
    'try any other tool. It was made in your browser and was never uploaded.',
  ]) line(p1, t);
  y -= 14;
  const cols = [64, 330, 450];
  const row = (cells: string[], font = regular) => { cells.forEach((c, i) => p1.drawText(c, { x: cols[i], y, size: 11, font, color: ink })); y -= 22; };
  row(['Item', 'Quantity', 'Amount'], bold);
  p1.drawLine({ start: { x: 64, y: y + 15 }, end: { x: 531, y: y + 15 }, thickness: 0.8, color: grey });
  row(['Poster printing, A2', '4', '1,200.00']);
  row(['Booklet design', '1', '3,500.00']);
  row(['Delivery', '1', '250.00']);
  p1.drawLine({ start: { x: 64, y: y + 15 }, end: { x: 531, y: y + 15 }, thickness: 0.8, color: grey });
  row(['Total', '', '4,950.00'], bold);
  y -= 24;
  line(p1, 'With regards,');
  line(p1, 'Accounts team');

  const p2 = doc.addPage([595, 842]);
  y = 770;
  line(p2, 'Terms', 64, 15, bold);
  y -= 6;
  for (const t of [
    '1. Payment is due within 30 days of the invoice date.',
    '2. Prices include delivery inside the city.',
    '3. Questions about this invoice can go to the accounts team.',
  ]) line(p2, t);

  const bytes = await doc.save();
  return new File([bytes], name, { type: 'application/pdf' });
}

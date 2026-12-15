import { openPdf, renderPage } from './pdf';
import type { PageArt } from './pdfToWordLayout';

/** The text-free copy of each page at 150 dpi, as the smaller of PNG and JPEG; blank pages give nothing. */
export async function renderArt(stripped: Uint8Array): Promise<(PageArt | undefined)[]> {
  const doc = await openPdf(stripped);
  try {
    const art: (PageArt | undefined)[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const canvas = await renderPage(doc, n, { scale: 150 / 72 });
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      if (data.some((value) => value < 250)) {
        const encode = (type: string) => new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This page is too large to render.'))), type, 0.85));
        const [png, jpg] = await Promise.all([encode('image/png'), encode('image/jpeg')]);
        const smaller = png.size <= jpg.size ? png : jpg;
        art.push({ type: smaller === png ? 'png' : 'jpg', data: new Uint8Array(await smaller.arrayBuffer()) });
      } else art.push(undefined);
      canvas.width = 0;
    }
    return art;
  } finally {
    await doc.loadingTask.destroy();
  }
}

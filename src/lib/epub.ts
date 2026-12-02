import JSZip from 'jszip';

export interface EpubChapter {
  title: string;
  text: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function textToParagraphs(text: string): string {
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  if (blocks.length === 0) return '<p></p>';

  return blocks
    .map((block) => {
      const lines = block
        .split('\n')
        .map((line) => escapeXml(line.trim()))
        .filter(Boolean)
        .join('<br/>');
      return `<p>${lines}</p>`;
    })
    .join('\n    ');
}

/**
 * Builds a standards-compliant EPUB 3 (+ EPUB 2 NCX fallback) archive from chapters.
 */
export async function buildEpub(
  title: string,
  chapters: EpubChapter[],
): Promise<Uint8Array> {
  const safeTitle = title.trim() || 'Untitled Book';
  const list = chapters.length > 0 ? chapters : [{ title: safeTitle, text: '' }];
  const bookId = `urn:uuid:${crypto.randomUUID()}`;
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const zip = new JSZip();
  // EPUB spec requires `mimetype` to be the first entry and stored uncompressed.
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`,
  );

  zip.file(
    'OEBPS/style.css',
    `body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.65;
  margin: 1.5em;
  color: #1a1a1a;
}
h1, h2 {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  line-height: 1.25;
  margin-top: 0.5em;
  margin-bottom: 0.8em;
}
p {
  margin: 0 0 0.9em;
  text-align: left;
}
`,
  );

  const manifestItems: string[] = [
    '<item id="style" href="style.css" media-type="text/css"/>',
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
  ];
  const spineItems: string[] = [];
  const navLinks: string[] = [];
  const ncxPoints: string[] = [];

  list.forEach((chapter, index) => {
    const num = index + 1;
    const id = `chap-${String(num).padStart(3, '0')}`;
    const href = `${id}.xhtml`;
    const chapTitle = chapter.title.trim() || `Chapter ${num}`;

    zip.file(
      `OEBPS/${href}`,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(chapTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <section>
    <h1>${escapeXml(chapTitle)}</h1>
    ${textToParagraphs(chapter.text)}
  </section>
</body>
</html>
`,
    );

    manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navLinks.push(`<li><a href="${href}">${escapeXml(chapTitle)}</a></li>`);
    ncxPoints.push(
      `<navPoint id="navPoint-${num}" playOrder="${num}">
      <navLabel><text>${escapeXml(chapTitle)}</text></navLabel>
      <content src="${href}"/>
    </navPoint>`,
    );
  });

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(safeTitle)}</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
      ${navLinks.join('\n      ')}
    </ol>
  </nav>
</body>
</html>
`,
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookId)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(safeTitle)}</text></docTitle>
  <navMap>
    ${ncxPoints.join('\n    ')}
  </navMap>
</ncx>
`,
  );

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(bookId)}</dc:identifier>
    <dc:title>${escapeXml(safeTitle)}</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>
`,
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function resolveZipPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0]);
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const parts = `${baseDir}/${cleanHref}`.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function extractReadableTextFromXhtml(xhtml: string): string {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xhtml, 'text/html');
    const body = doc.body;
    if (body) {
      const blocks: string[] = [];
      const walk = (root: Element) => {
        for (const child of Array.from(root.children)) {
          const tag = child.tagName.toUpperCase();
          if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|NAV)$/.test(tag)) continue;
          if (/^H[1-6]$/.test(tag)) {
            const txt = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (txt) {
              const level = tag === 'H1' ? '# ' : tag === 'H2' ? '## ' : '### ';
              blocks.push(`${level}${txt}`);
            }
            continue;
          }
          if (/^(P|LI|BLOCKQUOTE|PRE|DT|DD)$/.test(tag)) {
            const txt = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (txt) blocks.push(tag === 'LI' ? `- ${txt}` : txt);
            continue;
          }
          if (child.children.length > 0) {
            walk(child);
          } else {
            const txt = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (txt) blocks.push(txt);
          }
        }
      };
      walk(body);
      if (blocks.length > 0) return blocks.join('\n\n');
      return (body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
    }
  }

  return xhtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(p|div|h[1-6]|li|section|br)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses an EPUB archive and returns its title and plain/markdown-formatted chapter text.
 */
export async function parseEpub(
  bytes: Uint8Array,
): Promise<{ title: string; text: string }> {
  const zip = await JSZip.loadAsync(bytes);

  let opfPath: string | undefined;
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('text');
    const match = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (match) opfPath = match[1];
  }
  if (!opfPath) {
    const firstOpf = Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.opf'));
    opfPath = firstOpf;
  }

  let title = 'Untitled Book';
  const orderedPaths: string[] = [];

  if (opfPath && zip.file(opfPath)) {
    const opfXml = await zip.file(opfPath)!.async('text');
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

    const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    if (titleMatch?.[1]?.trim()) {
      title = titleMatch[1].replace(/<[^>]+>/g, '').trim();
    }

    const manifest = new Map<string, { href: string; properties?: string }>();
    for (const itemMatch of opfXml.matchAll(/<item\s+([^>]+?)\/?>/gi)) {
      const attrs = itemMatch[1];
      const id = attrs.match(/id=["']([^"']+)["']/i)?.[1];
      const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
      const properties = attrs.match(/properties=["']([^"']+)["']/i)?.[1];
      if (id && href) manifest.set(id, { href, properties });
    }

    for (const refMatch of opfXml.matchAll(/<itemref\s+([^>]+?)\/?>/gi)) {
      const idref = refMatch[1].match(/idref=["']([^"']+)["']/i)?.[1];
      if (!idref) continue;
      const item = manifest.get(idref);
      if (!item || item.properties?.split(/\s+/).includes('nav')) continue;
      orderedPaths.push(resolveZipPath(opfDir, item.href));
    }
  }

  if (orderedPaths.length === 0) {
    Object.keys(zip.files)
      .filter((name) => /\.(xhtml|html|htm)$/i.test(name) && !/nav\.xhtml$/i.test(name))
      .sort()
      .forEach((name) => orderedPaths.push(name));
  }

  const chapterTexts: string[] = [];
  for (const path of orderedPaths) {
    const entry = zip.file(path);
    if (!entry) continue;
    const raw = await entry.async('text');
    const extracted = extractReadableTextFromXhtml(raw);
    if (extracted) chapterTexts.push(extracted);
  }

  return {
    title,
    text: chapterTexts.join('\n\n'),
  };
}

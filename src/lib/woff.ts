// WOFF 1.0 -> sfnt (TrueType/OpenType) bytes. PDF viewers embed raw sfnt, not WOFF; the packaged fonts only ship as WOFF.
// Uses the platform's DecompressionStream (browsers and Node), so it adds no dependency.
const u32 = (v: DataView, o: number) => v.getUint32(o);

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function woffToSfnt(woff: Uint8Array): Promise<Uint8Array> {
  const v = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (u32(v, 0) !== 0x774f4646) throw new Error('not a WOFF font'); // 'wOFF'
  const n = v.getUint16(12), flavor = u32(v, 4), total = u32(v, 16);
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, flavor);
  o.setUint16(4, n);
  const pow = Math.floor(Math.log2(n));
  o.setUint16(6, 2 ** pow * 16); o.setUint16(8, pow); o.setUint16(10, n * 16 - 2 ** pow * 16);
  let pos = 12 + n * 16;
  for (let i = 0; i < n; i++) {
    const e = 44 + i * 20; // tag, offset, compLength, origLength, checksum
    const off = u32(v, e + 4), comp = u32(v, e + 8), orig = u32(v, e + 12);
    const raw = woff.subarray(off, off + comp);
    const table = comp < orig ? await inflate(raw) : raw;
    if (table.length !== orig) throw new Error('corrupt WOFF table');
    const d = 12 + i * 16;
    for (let k = 0; k < 4; k++) o.setUint8(d + k, v.getUint8(e + k));
    o.setUint32(d + 4, u32(v, e + 16)); o.setUint32(d + 8, pos); o.setUint32(d + 12, orig);
    out.set(table, pos);
    pos += (orig + 3) & ~3;
  }
  return out;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { md5 } from '../src/lib/md5.ts';

const enc = (s: string) => new TextEncoder().encode(s);

test('md5 matches the RFC 1321 test suite', () => {
  const vectors: [string, string][] = [
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 'd174ab98d277d9f5a5611c2c9f419d9f'],
    ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', '57edf4a22be3c955ac49da2e2107b67a'],
  ];
  for (const [input, hash] of vectors) assert.equal(md5(enc(input)), hash);
});

test('md5 agrees with node:crypto across padding boundaries and binary data', () => {
  for (const n of [55, 56, 57, 63, 64, 65, 119, 120, 1000, 100_000]) {
    const b = new Uint8Array(randomBytes(n));
    assert.equal(md5(b), createHash('md5').update(b).digest('hex'), `length ${n}`);
  }
});

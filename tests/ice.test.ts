import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iceConfig } from '../src/lib/ice.ts';

test('iceConfig: no ICE servers by default', () => assert.deepEqual(iceConfig(false).iceServers, []));
test('iceConfig: opt-in enables only the Google STUN server', () => assert.deepEqual(iceConfig(true).iceServers, [{ urls: 'stun:stun.l.google.com:19302' }]));

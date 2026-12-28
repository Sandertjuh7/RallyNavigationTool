import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatLocation, reverseGeocode } from '../.test-build/reverseGeocode.js';

test('formats city and street from a reverse geocode response', () => {
  assert.equal(formatLocation({ address: { city: 'Boxtel', road: 'Keulsebaan' } }), 'Boxtel (Keulsebaan)');
  assert.equal(formatLocation({ address: { village: 'Liempde' } }), 'Liempde (Street unavailable)');
  assert.equal(formatLocation({ address: { road: 'Main Road' } }), 'City unavailable (Main Road)');
  assert.throws(() => formatLocation({}), /no address/);
});

test('requests the snapped coordinate and surfaces provider errors', async () => {
  const original = globalThis.fetch;
  try {
    let url;
    globalThis.fetch = async (input) => {
      url = new URL(input);
      return new Response(JSON.stringify({ address: { town: 'Boxtel', road: 'Keulsebaan' } }));
    };
    const result = await reverseGeocode([5.3, 51.6], 'https://example.test/reverse', new AbortController().signal);
    assert.equal(result, 'Boxtel (Keulsebaan)');
    assert.equal(url.searchParams.get('lon'), '5.3');
    assert.equal(url.searchParams.get('lat'), '51.6');
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(reverseGeocode([5.4, 51.7], 'https://example.test/reverse', new AbortController().signal), /HTTP 503/);
  } finally {
    globalThis.fetch = original;
  }
});

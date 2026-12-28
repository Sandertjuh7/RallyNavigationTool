let nextRequest = 0;

export function formatLocation(data: unknown): string {
  if (typeof data !== 'object' || data === null || !('address' in data) ||
    typeof data.address !== 'object' || data.address === null) {
    throw new Error('The location service returned no address.');
  }
  const address = data.address as Record<string, unknown>;
  const first = (keys: string[]) => keys.map((key) => address[key])
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const city = first(['city', 'town', 'village', 'municipality', 'hamlet']);
  const street = first(['road', 'pedestrian', 'residential']);
  return `${city ?? 'City unavailable'} (${street ?? 'Street unavailable'})`;
}

export async function reverseGeocode(
  coordinate: [number, number], endpoint: string, signal: AbortSignal,
): Promise<string> {
  const now = Date.now();
  const wait = Math.max(0, nextRequest - now);
  nextRequest = Math.max(now, nextRequest) + 1100;
  if (wait) await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, wait);
    const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  signal.throwIfAborted();
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    format: 'jsonv2', addressdetails: '1', lat: String(coordinate[1]), lon: String(coordinate[0]),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
  if (!response.ok) throw new Error(`Location lookup failed (HTTP ${response.status}).`);
  return formatLocation(await response.json() as unknown);
}

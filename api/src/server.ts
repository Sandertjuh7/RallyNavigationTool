import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const app = createApp(process.env.OSRM_URL ?? 'https://router.project-osrm.org/',
  process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter');
app.listen(port, '127.0.0.1', () => {
  console.log(`Route API listening on http://127.0.0.1:${port}`);
});

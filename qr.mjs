// Gera o QR Code SÓ depois de confirmar que o endereço público responde (HTTP 200 + conteúdo da app).
import QRCode from 'qrcode';
import fs from 'node:fs';

const URL_PUBLICA = process.argv[2] || 'https://zilanboss140-del.github.io/casa-3d/';

const r = await fetch(URL_PUBLICA, { redirect: 'follow' });
const html = await r.text();
if (r.status !== 200 || !html.includes('Residência Contemporânea') || !r.url.startsWith('https://')) {
  console.error(`Endereço não confirmado: ${r.status} ${r.url}`);
  process.exit(1);
}
const app = await fetch(new URL('app.js', URL_PUBLICA));
if (app.status !== 200) { console.error('app.js indisponível: ' + app.status); process.exit(1); }
console.log(`Confirmado: ${r.url} (HTTP ${r.status}, app.js ${app.headers.get('content-length') || '?'} bytes)`);

fs.mkdirSync('qr', { recursive: true });
const opts = { errorCorrectionLevel: 'H', margin: 4, color: { dark: '#111214', light: '#ffffff' } };
await QRCode.toFile('qr/qr-casa-3d.png', URL_PUBLICA, { ...opts, width: 2000 });        // alta resolução para impressão
await QRCode.toFile('qr/qr-casa-3d-web.png', URL_PUBLICA, { ...opts, width: 600 });
fs.writeFileSync('qr/qr-casa-3d.svg', await QRCode.toString(URL_PUBLICA, { ...opts, type: 'svg' }));
fs.writeFileSync('qr/url.txt', URL_PUBLICA + '\n');
console.log('QR gerado em qr/ (PNG 2000px, PNG 600px, SVG) →', URL_PUBLICA);

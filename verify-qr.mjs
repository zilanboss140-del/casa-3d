import jsQR from 'jsqr'; import { PNG } from 'pngjs'; import fs from 'node:fs';
for (const f of ['qr/qr-casa-3d.png','qr/qr-casa-3d-web.png']) { const p = PNG.sync.read(fs.readFileSync(f)); const c = jsQR(new Uint8ClampedArray(p.data), p.width, p.height); console.log(f, p.width+'px', '->', c ? c.data : 'FALHOU'); }

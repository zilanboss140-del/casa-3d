// Servidor estático mínimo para testes locais: node serve.mjs [porta]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const port = Number(process.argv[2] || 5173);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };
http.createServer((req, res) => {
  // Apenas local: guardar capturas geradas pela app (PUT /__save?name=ficheiro.jpg com dataURL no corpo)
  if (req.method === 'PUT' && req.url.startsWith('/__save')) {
    const name = new URL(req.url, 'http://x').searchParams.get('name') || '';
    if (!/^[a-z0-9-]+\.(jpg|png)$/.test(name)) { res.writeHead(400); return res.end(); }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => { fs.writeFileSync(path.join(root, name), Buffer.from(body.split(',')[1], 'base64')); res.end('ok'); });
    return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, () => console.log(`http://localhost:${port}`));

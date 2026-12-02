// Acrescenta ?v=<hash> aos ficheiros JS/CSS nas páginas, para o navegador e o GitHub Pages nunca servirem versões antigas.
import fs from 'node:fs';
import crypto from 'node:crypto';
const h = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex').slice(0, 10);
const assets = ['app.js', 'comando.js', 'style.css'];
for (const page of ['index.html', 'comando.html']) {
  let s = fs.readFileSync(page, 'utf8');
  for (const a of assets) s = s.replace(new RegExp(`(["'])${a.replace('.', '\\.')}(\\?v=[0-9a-f]+)?(["'])`, 'g'), `$1${a}?v=${h(a)}$3`);
  fs.writeFileSync(page, s);
}
console.log('versões:', assets.map((a) => `${a}=${h(a)}`).join(' '));

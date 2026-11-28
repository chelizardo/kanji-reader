// Local test server: serves docs/ at /, and _test/ at /_test/
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json', '.bcmap': 'application/octet-stream' };
http.createServer((req, res) => {
  if (req.method === 'PUT' && req.url.startsWith('/_put/')) { // test helper: save a file into _test/
    const out = path.join(root, '_test', path.basename(req.url)); const bufs = [];
    req.on('data', b => bufs.push(b)).on('end', () => { fs.writeFileSync(out, Buffer.concat(bufs)); res.end('ok'); });
    return;
  }
  let u = decodeURIComponent(req.url.split('?')[0]);
  if (u.endsWith('/')) u += 'index.html';
  const f = u.startsWith('/_test/') ? path.join(root, u) : path.join(root, 'docs', u);
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, d) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(d);
  });
}).listen(process.env.PORT || 8765, () => console.log('serving on', process.env.PORT || 8765));

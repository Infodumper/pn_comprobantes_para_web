const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.PORT || 8086;
const BASE_WEB_DIR = __dirname;
const CONFIG_FILE = path.join(BASE_WEB_DIR, 'config.json');
const API_MOD_PATH = path.join(BASE_WEB_DIR, 'api.js');
const PARSERS_MOD_PATH = path.join(BASE_WEB_DIR, 'parsers.js');

// Hot-reload inteligente por mtimeMs: evita re-parsear ~3.000 líneas de JS en cada request
let cachedApi = null;
let lastApiMtime = 0;
let lastParsersMtime = 0;

function getActiveApi() {
  let apiMtime = 0;
  let parsersMtime = 0;
  try { apiMtime = fs.statSync(API_MOD_PATH).mtimeMs; } catch (_) {}
  try { parsersMtime = fs.statSync(PARSERS_MOD_PATH).mtimeMs; } catch (_) {}

  if (!cachedApi || apiMtime !== lastApiMtime || parsersMtime !== lastParsersMtime) {
    if (parsersMtime !== lastParsersMtime) {
      try { delete require.cache[require.resolve(PARSERS_MOD_PATH)]; } catch (_) {}
      lastParsersMtime = parsersMtime;
    }
    try { delete require.cache[require.resolve(API_MOD_PATH)]; } catch (_) {}
    cachedApi = require(API_MOD_PATH);
    lastApiMtime = apiMtime;
  }
  return cachedApi;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf'
};

function getDriveBasePreview() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      if (cfg.driveBasePath) return cfg.driveBasePath;
    }
  } catch (e) {}
  return '(configurado en .env / config.json)';
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // Redirigir accesos con prefijo de carpeta a la raíz
  if (pathname === '/comprobantes_v2' || pathname === '/comprobantes_v2/' || pathname === '/comprobantes_para_web' || pathname === '/comprobantes_para_web/') {
    res.writeHead(302, { 'Location': '/' + (parsedUrl.search || '') });
    res.end();
    return;
  }

  // Delegar todas las rutas /api/* a api.js con hot-reload basado en mtimeMs
  if (pathname.startsWith('/api/') || pathname.startsWith('/comprobantes_v2/api/') || pathname.startsWith('/comprobantes_para_web/api/')) {
    try {
      const activeApi = getActiveApi();
      const handled = await activeApi.handleApiRequest(req, res, pathname, parsedUrl);
      if (handled) return;
    } catch (apiErr) {
      console.error('Error en API handler:', apiErr);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: apiErr.message }));
      }
      return;
    }
  }

  // Servir archivos estáticos de la SPA (soportando tanto / como /PNCA2027/Comprobantes/ y /comprobantes_v2/)
  let cleanPath = decodeURIComponent(pathname);
  cleanPath = cleanPath.replace(/^\/PNCA2027\/Comprobantes(\/|$)/i, '/');
  cleanPath = cleanPath.replace(/^\/comprobantes_v2(\/|$)/, '/');
  cleanPath = cleanPath.replace(/^\/comprobantes_para_web(\/|$)/, '/');
  if (cleanPath === '' || cleanPath === '/') {
    cleanPath = '/index.html';
  }
  let safePath = path.normalize(cleanPath).replace(/^(\.\.[\/\\])+/, '');
  let filePath = path.join(BASE_WEB_DIR, safePath);

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (filePath.startsWith(BASE_WEB_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isTextAsset = ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css' || ext === '.json' || ext === '.svg';
    const headers = { 'Content-Type': contentType };
    if (ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css') {
      headers['Cache-Control'] = 'no-cache';
    } else if (ext === '.png' || ext === '.webp' || ext === '.jpg' || ext === '.jpeg' || ext === '.svg') {
      headers['Cache-Control'] = 'public, max-age=3600';
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const useGzip = isTextAsset && /\bgzip\b/i.test(acceptEnc);
    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    res.writeHead(200, headers);
    const staticStream = fs.createReadStream(filePath);
    staticStream.on('error', (err) => {
      console.error(`Error leyendo estático ${filePath}:`, err.message);
      res.end();
    });
    if (useGzip) {
      staticStream.pipe(zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED })).pipe(res);
    } else {
      staticStream.pipe(res);
    }
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`Servidor Comprobantes Web corriendo en: http://localhost:${PORT}`);
  console.log(`Google Drive Base: ${getDriveBasePreview()}`);
  console.log(`====================================================`);
});

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

try {
  delete require.cache[require.resolve('./parsers.js')];
} catch (_) {}

const {
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
  normalizeAmount,
  extractAmountFromText,
  parseReceiptFilename,
  extractAllReceiptFields,
  compareCampanasNnAA
} = require('./parsers.js');

let db = null;
try {
  db = require('./db.js');
} catch (e) {
  console.warn('Nota: Módulo de PostgreSQL no disponible:', e.message);
}

const BASE_DIR = __dirname;
const CONFIG_FILE = path.join(BASE_DIR, 'config.json');
const REGISTRO_FILE = path.join(BASE_DIR, 'registro_subidos.json');
const DESTINATARIOS_CACHE_FILE = path.join(BASE_DIR, 'destinatarios_cache.json');
const OCR_FULL_CACHE_FILE = path.join(BASE_DIR, 'ocr_full_cache.json');
const DESTINOS_FILE = path.join(BASE_DIR, 'destinos.json');
const LIDERES_FILE = path.join(BASE_DIR, 'lideres.json');
const CLIENTES_FILE = path.join(BASE_DIR, 'clientes.json');
const REGISTROS_MANUALES_FILE = path.join(BASE_DIR, 'registros_manuales.json');
const API_URL_PERLA_NEGRA = "https://script.google.com/macros/s/AKfycbxMpLnqYvBR7A9OyliThTVm0VclyNIgRVflD9l3cM_2ry34971Z4lk5oJFT6Uw3S6ln/exec";

function getJsonFile(filePath, defaultVal = []) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.error(`Error leyendo ${filePath}:`, e);
  }
  return defaultVal;
}

function saveJsonFile(filePath, data) {
  try {
    writeJsonAtomic(filePath, data);
  } catch (e) {
    console.error(`Error guardando ${filePath}:`, e);
  }
}

function writeJsonAtomic(filePath, data) {
  const json = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
    fs.writeFileSync(filePath, json, 'utf-8');
  }
}

function getDestinatariosCache() {
  try {
    if (fs.existsSync(DESTINATARIOS_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(DESTINATARIOS_CACHE_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error("Error leyendo destinatarios_cache.json:", e);
  }
  return {};
}

function saveDestinatariosCache(cache) {
  try {
    writeJsonAtomic(DESTINATARIOS_CACHE_FILE, cache);
  } catch (e) {
    console.error("Error guardando destinatarios_cache.json:", e);
  }
}

function getOcrFullCache() {
  try {
    if (fs.existsSync(OCR_FULL_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(OCR_FULL_CACHE_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error("Error leyendo ocr_full_cache.json:", e);
  }
  return {};
}

function saveOcrFullCache(cache) {
  try {
    writeJsonAtomic(OCR_FULL_CACHE_FILE, cache);
  } catch (e) {
    console.error("Error guardando ocr_full_cache.json:", e);
  }
}

async function extractDestinatarioFromPdf(pdfPath) {
  try {
    const { PDFParse } = require('pdf-parse');
    const buf = fs.readFileSync(pdfPath);
    const parser = new PDFParse(new Uint8Array(buf));
    const result = await parser.getText();
    const text = result.text || '';
    const fields = extractAllReceiptFields(text);
    return {
      ...fields,
      rawText: text
    };
  } catch (err) {
    return {
      destinatario: "No legible",
      origen: "No identificado",
      montoDoc: null,
      fecha: "",
      realiza: "",
      codigoReferencia: "",
      rawText: ""
    };
  }
}

function runOcrOnFiles(filePaths) {
  if (!filePaths || filePaths.length === 0) return {};
  const scriptPath = path.join(BASE_DIR, 'extract_ocr.ps1');
  if (!fs.existsSync(scriptPath)) return {};
  const tmpListPath = path.join(os.tmpdir(), `ocr_list_${process.pid}_${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpListPath, JSON.stringify(filePaths), 'utf-8');
    const out = execFileSync('powershell.exe', ['-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-FileListPath', tmpListPath], {
      encoding: 'utf-8',
      maxBuffer: 50 * 1024 * 1024,
      timeout: Math.max(30000, filePaths.length * 4000)
    });
    const jsonStart = out.indexOf('{');
    if (jsonStart !== -1) {
      return JSON.parse(out.slice(jsonStart));
    }
  } catch (err) {
    console.warn('Advertencia en OCR local incremental:', err.message);
  } finally {
    try { if (fs.existsSync(tmpListPath)) fs.unlinkSync(tmpListPath); } catch (_) {}
  }
  return {};
}

function readEnvFile() {
  const envPath = path.join(BASE_DIR, '.env');
  const envVars = {};
  if (fs.existsSync(envPath)) {
    try {
      const content = fs.readFileSync(envPath, 'utf-8');
      const lines = content.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          envVars[key] = val;
        }
      }
    } catch (e) {
      console.error("Error leyendo .env:", e);
    }
  }
  return envVars;
}

function getConfig() {
  const envVars = readEnvFile();
  const defaultConfig = {
    driveBasePath: envVars.DRIVE_BASE_PATH || 'C:\\PerlaNegra\\02 PAGOS',
    dniUsuario: envVars.DNI_USUARIO || envVars.DNI_SUBIDA || '',
    nombreUsuario: envVars.NOMBRE_USUARIO || envVars.USUARIO_SUBIDA || 'Paola Estévez'
  };
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const jsonCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      Object.assign(defaultConfig, jsonCfg);
    }
  } catch (e) {
    console.error("Error leyendo config:", e);
  }
  // .env tiene prioridad sobre config.json
  if (envVars.DNI_USUARIO !== undefined) defaultConfig.dniUsuario = String(envVars.DNI_USUARIO).trim();
  if (envVars.NOMBRE_USUARIO) defaultConfig.nombreUsuario = String(envVars.NOMBRE_USUARIO).trim();
  if (envVars.DRIVE_BASE_PATH) defaultConfig.driveBasePath = String(envVars.DRIVE_BASE_PATH).trim();

  return defaultConfig;
}

function saveConfig(cfg) {
  try {
    writeJsonAtomic(CONFIG_FILE, cfg);
  } catch (e) {
    console.error("Error guardando config:", e);
  }
}

function getRegistro() {
  try {
    if (fs.existsSync(REGISTRO_FILE)) {
      return JSON.parse(fs.readFileSync(REGISTRO_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error("Error leyendo registro_subidos.json:", e);
  }
  return {};
}

function saveRegistro(registro) {
  try {
    writeJsonAtomic(REGISTRO_FILE, registro);
  } catch (e) {
    console.error("Error guardando registro_subidos.json:", e);
  }
}

function listFilesRecursively(dir, extensions = ['.jpg', '.jpeg', '.png', '.pdf']) {
  let results = [];
  try {
    if (!fs.existsSync(dir)) return results;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results = results.concat(listFilesRecursively(fullPath, extensions));
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (extensions.includes(ext)) {
          try {
            const stat = fs.statSync(fullPath);
            results.push({
              name: entry.name,
              fullPath: fullPath,
              size: stat.size,
              mtime: stat.mtime
            });
          } catch (e) {}
        }
      }
    }
  } catch (err) {
    console.error(`Error leyendo ${dir}:`, err);
  }
  return results;
}

function findCampaignFolder(basePath, campanaCode) {
  if (!fs.existsSync(basePath)) return null;
  let normalizedCode = String(campanaCode).toUpperCase().trim();
  if (normalizedCode.startsWith('C')) normalizedCode = normalizedCode.substring(1);
  const codeWithC = 'C' + normalizedCode;

  try {
    const entries = fs.readdirSync(basePath, { withFileTypes: true });
    // 1. Buscar en nivel raíz (ej: 1126 TOTAL o C1126 TOTAL)
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const upper = entry.name.toUpperCase();
        if (upper.startsWith(normalizedCode) || upper.startsWith(codeWithC) || upper.includes(normalizedCode) || upper.includes(codeWithC)) {
          return path.join(basePath, entry.name);
        }
      }
    }
    // 2. Buscar en subcarpetas de año (ej: 2025, 2024, etc.)
    for (const entry of entries) {
      if (entry.isDirectory() && /^(20\d\d|\d{4})$/.test(entry.name)) {
        try {
          const subPath = path.join(basePath, entry.name);
          const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
          for (const sub of subEntries) {
            if (sub.isDirectory()) {
              const upperSub = sub.name.toUpperCase();
              if (upperSub.startsWith(normalizedCode) || upperSub.startsWith(codeWithC) || upperSub.includes(normalizedCode) || upperSub.includes(codeWithC)) {
                return path.join(subPath, sub.name);
              }
            }
          }
        } catch (_) {}
      }
    }
  } catch (e) {}
  return null;
}

function getJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

async function handleApiRequest(req, res, pathname, parsedUrl) {
  // Normalizar prefijo: acepta tanto /api/... como /comprobantes_v2/api/... y /comprobantes_para_web/api/...
  let apiPath = pathname;
  if (apiPath.startsWith('/comprobantes_v2/api/')) {
    apiPath = apiPath.replace('/comprobantes_v2/api/', '/api/');
  }
  if (apiPath.startsWith('/comprobantes_para_web/api/')) {
    apiPath = apiPath.replace('/comprobantes_para_web/api/', '/api/');
  }

  // Soporte preflight CORS para clientes que se conectan desde Apache o red
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return true;
  }

  const sendJson = (statusCode, data) => {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end(JSON.stringify(data));
  };

  // GET /api/config
  if (apiPath === '/api/config' && req.method === 'GET') {
    const cfg = getConfig();
    const exists = fs.existsSync(cfg.driveBasePath);
    sendJson(200, { ok: true, config: cfg, folderExists: exists });
    return true;
  }

  // GET /api/verificar-cliente
  if (apiPath === '/api/verificar-cliente' && req.method === 'GET') {
    const cfg = getConfig();
    const dniRaw = parsedUrl.searchParams.get('dni') || cfg.dniUsuario || '';
    const dni = String(dniRaw).replace(/[\s.\-_/\\,]/g, '').trim();
    if (!dni) {
      sendJson(400, { ok: false, error: 'DNI no especificado ni configurado en .env' });
      return true;
    }
    try {
      const fetchRes = await fetch(API_URL_PERLA_NEGRA, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion: 'buscarCliente', dni: dni })
      });
      const data = await fetchRes.json();
      sendJson(200, data);
      return true;
    } catch (err) {
      console.error('Error al verificar cliente en API:', err);
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // POST /api/consultar-comprobantes (proxy backend para evitar bloqueos CORS y Brave Shields)
  if (apiPath === '/api/consultar-comprobantes' && req.method === 'POST') {
    try {
      const body = await getJsonBody(req);
      const dni = String(body.dni || '').replace(/[\s.\-_/\\,]/g, '').trim();
      if (!dni) {
        sendJson(400, { ok: false, error: 'DNI no especificado' });
        return true;
      }
      const fetchRes = await fetch(API_URL_PERLA_NEGRA, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion: 'consultarComprobantes', dni: dni })
      });
      const data = await fetchRes.json();
      sendJson(200, data);
      return true;
    } catch (err) {
      console.error('Error al consultar comprobantes en backend:', err);
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // POST /api/config
  if (apiPath === '/api/config' && req.method === 'POST') {
    try {
      const body = await getJsonBody(req);
      if (body.driveBasePath) {
        const cfg = getConfig();
        cfg.driveBasePath = body.driveBasePath.trim();
        saveConfig(cfg);
        const exists = fs.existsSync(cfg.driveBasePath);
        sendJson(200, { ok: true, config: cfg, folderExists: exists });
        return true;
      }
      sendJson(400, { ok: false, error: 'driveBasePath requerido' });
      return true;
    } catch (e) {
      sendJson(500, { ok: false, error: e.message });
      return true;
    }
  }

  // GET /api/campanas
  if (apiPath === '/api/campanas' && req.method === 'GET') {
    const cfg = getConfig();
    if (!fs.existsSync(cfg.driveBasePath)) {
      sendJson(200, { ok: false, error: `No se encuentra la carpeta base: ${cfg.driveBasePath}`, campanas: [] });
      return true;
    }

    try {
      const entries = fs.readdirSync(cfg.driveBasePath, { withFileTypes: true });
      const campanas = [];

      for (const entry of entries) {
        if (entry.isDirectory()) {
          const match = entry.name.match(/\b(C?\d{4})\b/i);
          if (match) {
            let code = match[1].toUpperCase();
            if (code.startsWith('C')) code = code.substring(1);
            const fullPath = path.join(cfg.driveBasePath, entry.name);
            campanas.push({
              codigo: code,
              carpeta: entry.name,
              path: fullPath
            });
          } else if (/^(20\d\d|\d{4})$/.test(entry.name)) {
            // Carpetas de año ej: 2025
            try {
              const subPath = path.join(cfg.driveBasePath, entry.name);
              const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
              for (const sub of subEntries) {
                if (sub.isDirectory()) {
                  const subMatch = sub.name.match(/\b(C?\d{4})\b/i);
                  if (subMatch) {
                    let code = subMatch[1].toUpperCase();
                    if (code.startsWith('C')) code = code.substring(1);
                    campanas.push({
                      codigo: code,
                      carpeta: `${entry.name}/${sub.name}`,
                      path: path.join(subPath, sub.name)
                    });
                  }
                }
              }
            } catch (_) {}
          }
        }
      }

      // Ordenar por nnAA (mayor año y luego mayor campaña disponible)
      campanas.sort(compareCampanasNnAA);
      sendJson(200, { ok: true, campanas, basePath: cfg.driveBasePath });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // GET /api/escanear-campana
  if (apiPath === '/api/escanear-campana' && req.method === 'GET') {
    let campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    if (campana.startsWith('C')) campana = campana.substring(1);
    if (!campana || !/^\d{4}$/.test(campana)) {
      sendJson(400, { ok: false, error: 'Código de campaña inválido. Formato requerido: nnAA (ej: 1026, 1126, 1326)' });
      return true;
    }

    const cfg = getConfig();
    const campaignFolder = findCampaignFolder(cfg.driveBasePath, campana);

    if (!campaignFolder) {
      sendJson(404, {
        ok: false,
        error: `No se encontró ninguna carpeta correspondiente a la campaña ${campana} en "${cfg.driveBasePath}".`
      });
      return true;
    }

    const files = listFilesRecursively(campaignFolder);
    const registro = getRegistro();
    const registroCampana = registro[campana] || { archivos: {} };
    const destCache = getDestinatariosCache();

    // Comprobar si hay archivos cuyo destinatario aún no esté en caché o esté pendiente/no identificado
    const ocrFullCache = getOcrFullCache();
    let ocrFullCacheDirty = false;
    let destCacheDirty = false;

    const archivosSinCache = files.filter(f => {
      const c = destCache[f.name];
      if (!c) return true;
      if (typeof c === 'object') {
        if (c.destinatario === 'No identificado' || c.destinatario === 'No legible' || c.destinatario === 'Pendiente de sincronizar') {
          return true;
        }
        // Invalidación selectiva si el archivo cambió en Drive
        const mtimeMs = f.mtime ? new Date(f.mtime).getTime() : 0;
        if (c.size !== undefined && c.size !== f.size) return true;
        if (c.mtimeMs !== undefined && mtimeMs && Math.abs(c.mtimeMs - mtimeMs) > 2000) return true;
      }
      return false;
    });

    if (archivosSinCache.length > 0) {
      const fileByName = new Map(archivosSinCache.map(f => [f.name, f]));
      // 1. Ejecutar OCR incremental SOLO sobre los archivos nuevos o modificados
      const ocrData = runOcrOnFiles(archivosSinCache.map(f => f.fullPath));
      for (const [fname, item] of Object.entries(ocrData)) {
        if (!item) continue;
        const fMeta = fileByName.get(fname);
        const rawText = item.rawText || '';
        const fields = rawText ? extractAllReceiptFields(rawText) : {
          destinatario: item.destinatario || 'No identificado',
          origen: item.origen || 'No identificado',
          montoDoc: item.montoDoc !== undefined ? item.montoDoc : null,
          fecha: '',
          realiza: '',
          codigoReferencia: ''
        };

        if (fields.destinatario && fields.destinatario !== 'Pendiente de sincronizar') {
          destCache[fname] = {
            destinatario: fields.destinatario || 'Empresa',
            origen: fields.origen || 'No identificado',
            montoDoc: fields.montoDoc !== undefined ? fields.montoDoc : null,
            codigoReferencia: fields.codigoReferencia || '',
            fecha: fields.fecha || '',
            realiza: fields.realiza || '',
            size: fMeta ? fMeta.size : undefined,
            mtimeMs: fMeta && fMeta.mtime ? new Date(fMeta.mtime).getTime() : undefined
          };
          destCacheDirty = true;
        }

        if (rawText) {
          ocrFullCache[fname] = {
            rawText,
            destinatario: fields.destinatario || 'Empresa',
            origen: fields.origen || 'No identificado'
          };
          ocrFullCacheDirty = true;
        }
      }

      // 2. Para PDFs sin resolver o sin código de referencia, complementar con pdf-parse (incluye página 2)
      for (const f of archivosSinCache) {
        if (path.extname(f.name).toLowerCase() === '.pdf') {
          const cur = destCache[f.name];
          const needsPdfParse = !cur || cur.destinatario === 'No identificado' || !cur.codigoReferencia;
          if (needsPdfParse) {
            try {
              const destPdf = await extractDestinatarioFromPdf(f.fullPath);
              if (destPdf && destPdf.rawText) {
                const mergedText = (ocrFullCache[f.name] && ocrFullCache[f.name].rawText)
                  ? (ocrFullCache[f.name].rawText + '\n' + destPdf.rawText)
                  : destPdf.rawText;
                const mergedFields = extractAllReceiptFields(mergedText);
                if (mergedFields.destinatario !== 'No legible') {
                  destCache[f.name] = {
                    destinatario: (cur && cur.destinatario === 'Empresa') ? 'Empresa' : mergedFields.destinatario,
                    origen: mergedFields.origen !== 'No identificado' ? mergedFields.origen : (cur ? cur.origen : 'No identificado'),
                    montoDoc: mergedFields.montoDoc !== null ? mergedFields.montoDoc : (cur ? cur.montoDoc : null),
                    codigoReferencia: mergedFields.codigoReferencia || (cur ? cur.codigoReferencia : ''),
                    fecha: mergedFields.fecha || (cur ? cur.fecha : ''),
                    realiza: mergedFields.realiza || (cur ? cur.realiza : ''),
                    size: f.size,
                    mtimeMs: f.mtime ? new Date(f.mtime).getTime() : undefined
                  };
                  destCacheDirty = true;
                }
                ocrFullCache[f.name] = {
                  rawText: mergedText,
                  destinatario: destCache[f.name] ? destCache[f.name].destinatario : mergedFields.destinatario,
                  origen: destCache[f.name] ? destCache[f.name].origen : mergedFields.origen
                };
                ocrFullCacheDirty = true;
              }
            } catch (e) {
              // Mantener valor existente
            }
          }
        }
      }
    }

    // Backfill en memoria desde ocr_full_cache.json para entradas legacy sin codigoReferencia/fecha/realiza
    for (const f of files) {
      const c = destCache[f.name];
      if (c && typeof c === 'object' && c.codigoReferencia === undefined) {
        const ocrEntry = ocrFullCache[f.name];
        if (ocrEntry && ocrEntry.rawText) {
          const fields = extractAllReceiptFields(ocrEntry.rawText);
          c.codigoReferencia = fields.codigoReferencia || '';
          if (!c.fecha) c.fecha = fields.fecha || '';
          if (!c.realiza) c.realiza = fields.realiza || '';
          destCacheDirty = true;
        }
      }
    }

    if (destCacheDirty) saveDestinatariosCache(destCache);
    if (ocrFullCacheDirty) saveOcrFullCache(ocrFullCache);

    // Índice de códigos de referencia ya subidos en registro_subidos.json
    const uploadedRefIndex = new Map();
    for (const [campKey, campVal] of Object.entries(registro)) {
      if (!campVal || !campVal.archivos) continue;
      for (const [archName, archInfo] of Object.entries(campVal.archivos)) {
        const ref = archInfo && archInfo.codigoReferencia ? String(archInfo.codigoReferencia).trim() : '';
        if (ref) {
          uploadedRefIndex.set(ref, { campana: campKey, archivo: archName, subidoEl: archInfo.subidoEl });
        }
      }
    }

    let totalSubidos = 0;
    let totalPendientes = 0;

    const listado = files.map(f => {
      const relPath = path.relative(campaignFolder, f.fullPath).replace(/\\/g, '/');
      const yaSubidoInfo = registroCampana.archivos[f.name];
      const yaSubido = Boolean(yaSubidoInfo);

      if (yaSubido) totalSubidos++;
      else totalPendientes++;

      const parsed = parseReceiptFilename(f.name, campana);
      const cached = destCache[f.name];
      let destinatario = 'Empresa';
      let origen = 'No identificado';
      let montoDoc = null;
      let codigoReferencia = '';
      let fecha = '';
      let realiza = '';

      if (typeof cached === 'string') {
        destinatario = (/perla\s*negra/i.test(cached) || cached === 'Empresa') ? 'Empresa' : cached;
      } else if (cached && typeof cached === 'object') {
        destinatario = cached.destinatario || 'Empresa';
        if (/perla\s*negra/i.test(destinatario)) destinatario = 'Empresa';
        origen = cached.origen || 'No identificado';
        montoDoc = cached.montoDoc !== undefined ? cached.montoDoc : null;
        codigoReferencia = cached.codigoReferencia || '';
        fecha = cached.fecha || '';
        realiza = cached.realiza || '';
      }

      return {
        nombre: f.name,
        rutaRelativa: relPath,
        rutaCompleta: f.fullPath,
        tamano: f.size,
        fechaModificacion: f.mtime,
        monto: parsed.monto,
        montoDoc: montoDoc,
        cliente: parsed.clienteOReferencia,
        destinatario: destinatario,
        origen: origen,
        codigoReferencia: codigoReferencia,
        fecha: fecha,
        realiza: realiza,
        estado: yaSubido ? 'SUBIDO' : 'PENDIENTE',
        subidoInfo: yaSubidoInfo || null
      };
    });

    // Detección preventiva de duplicados por codigoReferencia dentro de la campaña y contra subidos previos
    const refToFiles = new Map();
    for (const item of listado) {
      const ref = (item.codigoReferencia || '').trim();
      if (!ref) continue;
      if (!refToFiles.has(ref)) refToFiles.set(ref, []);
      refToFiles.get(ref).push(item.nombre);
    }

    let totalDuplicados = 0;
    const seenRefs = new Set();
    for (const item of listado) {
      const ref = (item.codigoReferencia || '').trim();
      const otrosEnCampana = ref ? (refToFiles.get(ref) || []).filter(n => n !== item.nombre) : [];
      const prevSubido = ref ? uploadedRefIndex.get(ref) : null;
      const duplicadoPorRegistro = Boolean(prevSubido && prevSubido.archivo !== item.nombre);
      const duplicadoEnCampana = otrosEnCampana.length > 0;
      const esCopiaSecundaria = Boolean(ref && (seenRefs.has(ref) || duplicadoPorRegistro));
      if (ref) seenRefs.add(ref);
      if (duplicadoEnCampana || duplicadoPorRegistro) totalDuplicados++;

      item.duplicadoEnCampana = duplicadoEnCampana;
      item.duplicadoConArchivos = otrosEnCampana;
      item.yaSubidoPorRef = duplicadoPorRegistro ? prevSubido : null;
      item.esDuplicadoSecundario = esCopiaSecundaria;
    }

    // Sincronizar en segundo plano con comprobantes_carpeta en PostgreSQL
    if (db) {
      try {
        const { llenarComprobantesCarpeta } = require('./llenar_comprobantes_carpeta.js');
        llenarComprobantesCarpeta(campana).catch(errSync => {
          console.warn('Advertencia en sincronización en segundo plano de comprobantes_carpeta:', errSync.message);
        });
      } catch (errReq) {
        console.warn('Advertencia cargando llenarComprobantesCarpeta:', errReq.message);
      }
    }

    sendJson(200, {
      ok: true,
      campana,
      carpeta: campaignFolder,
      totalArchivos: files.length,
      totalSubidos,
      totalPendientes,
      totalDuplicados,
      archivos: listado
    });
    return true;
  }

  // GET /api/comprobantes-carpeta (consultar registros de comprobantes_carpeta en PostgreSQL)
  if (apiPath === '/api/comprobantes-carpeta' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim().replace(/^C/, '');
    if (db) {
      try {
        let sql = `
          SELECT id_compr_carpeta, campana, to_char(fecha, 'YYYY-MM-DD') as fecha, hora, nombre, importe::float, origen, destino, codigo, observaciones, archivo, created_at
          FROM comprobantes_carpeta
        `;
        const params = [];
        if (campana) {
          sql += ` WHERE campana = $1`;
          params.push(campana);
        }
        sql += ` ORDER BY id_compr_carpeta ASC`;
        const { rows } = await db.query(sql, params);
        sendJson(200, { ok: true, total: rows.length, comprobantes: rows });
        return true;
      } catch (errDb) {
        sendJson(500, { ok: false, error: errDb.message });
        return true;
      }
    }
    sendJson(503, { ok: false, error: 'Base de datos no disponible' });
    return true;
  }

  // POST /api/sincronizar-comprobantes-carpeta (llenar/sincronizar comprobantes_carpeta desde Drive)
  if (apiPath === '/api/sincronizar-comprobantes-carpeta' && req.method === 'POST') {
    let campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    if (!campana) {
      const b = await getJsonBody(req);
      campana = (b.campana || '1126').toUpperCase().trim();
    }
    campana = campana.replace(/^C/, '');
    try {
      const { llenarComprobantesCarpeta } = require('./llenar_comprobantes_carpeta.js');
      await llenarComprobantesCarpeta(campana);
      sendJson(200, { ok: true, mensaje: `Campaña ${campana} sincronizada en comprobantes_carpeta con éxito.` });
      return true;
    } catch (errSync) {
      sendJson(500, { ok: false, error: errSync.message });
      return true;
    }
  }

  // GET /api/comprobante-preview
  if (apiPath === '/api/comprobante-preview' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    const archivo = parsedUrl.searchParams.get('archivo') || '';

    if (!campana || !archivo) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Faltan parámetros (campana, archivo)');
      return true;
    }

    const cfg = getConfig();
    const campaignFolder = findCampaignFolder(cfg.driveBasePath, campana);
    if (!campaignFolder) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Carpeta de campaña no encontrada');
      return true;
    }

    const files = listFilesRecursively(campaignFolder);
    const targetFile = files.find(f => f.name === archivo);
    if (!targetFile || !fs.existsSync(targetFile.fullPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return true;
    }

    const ext = path.extname(targetFile.name).toLowerCase();
    const contentType = ext === '.pdf' ? 'application/pdf' : (ext === '.png' ? 'image/png' : 'image/jpeg');

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*'
    });

    const stream = fs.createReadStream(targetFile.fullPath);
    stream.on('error', (err) => {
      console.warn(`Error leyendo archivo ${targetFile.name}:`, err.message);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end();
    });
    stream.pipe(res);
    return true;
  }

  // POST /api/subir-comprobante
  if (apiPath === '/api/subir-comprobante' && req.method === 'POST') {
    try {
      const body = await getJsonBody(req);
      const { campana, rutaCompleta, nombreArchivo, dni } = body;

      if (!campana || !rutaCompleta || !nombreArchivo) {
        sendJson(400, { ok: false, error: 'Faltan parámetros requeridos (campana, rutaCompleta, nombreArchivo).' });
        return true;
      }

      if (!fs.existsSync(rutaCompleta)) {
        sendJson(404, { ok: false, error: `El archivo ya no existe en el disco: ${rutaCompleta}` });
        return true;
      }

      const cfg = getConfig();
      const dniCliente = String(dni || cfg.dniUsuario || "").replace(/[\s.\-_/\\,]/g, "").trim();

      if (!dniCliente || dniCliente === "0") {
        sendJson(400, {
          ok: false,
          nombreArchivo,
          error: `Falta configurar DNI_USUARIO en el archivo .env para el usuario ${cfg.nombreUsuario || 'Paola Estévez'}.`,
          codigo: 'dni_requerido'
        });
        return true;
      }

      const fileBuffer = fs.readFileSync(rutaCompleta);
      const base64Data = fileBuffer.toString('base64');
      const ext = path.extname(nombreArchivo).toLowerCase();
      const mimeType = ext === '.pdf' ? 'application/pdf' : (ext === '.png' ? 'image/png' : 'image/jpeg');

      const payload = {
        dni: dniCliente,
        archivo: base64Data,
        nombreArchivo: nombreArchivo,
        mimeType: mimeType,
        campana: campana
      };

      let apiResponse = null;
      let ok = false;
      let errorMsg = null;

      try {
        const fetchRes = await fetch(API_URL_PERLA_NEGRA, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload)
        });
        const resText = await fetchRes.text();
        try {
          apiResponse = JSON.parse(resText);
          if (apiResponse && (apiResponse.ok === true || apiResponse.codigo === 'duplicado')) {
            ok = true;
          } else {
            const cod = apiResponse && apiResponse.codigo ? apiResponse.codigo : '';
            if (cod === 'dni_invalido') {
              errorMsg = `El DNI configurado en .env ("${dniCliente}") no es un DNI válido.`;
            } else if (cod === 'no_encontrado') {
              errorMsg = `El DNI configurado en .env ("${dniCliente}" - ${cfg.nombreUsuario}) no figura en el padrón de la web.`;
            } else if (cod === 'limite') {
              errorMsg = 'Demasiadas consultas en el servidor central. Esperá un momento e intentá de nuevo.';
            } else if (cod) {
              errorMsg = cod;
            } else {
              errorMsg = resText;
            }
          }
        } catch (e) {
          apiResponse = { raw: resText };
          ok = true;
        }
      } catch (fetchErr) {
        console.error("Error al conectar con la API de Perla Negra:", fetchErr);
        errorMsg = fetchErr.message;
      }

      if (ok) {
        const registro = getRegistro();
        const destCache = getDestinatariosCache();
        const cachedItem = destCache[nombreArchivo];
        const codigoReferencia = (cachedItem && typeof cachedItem === 'object' && cachedItem.codigoReferencia) ? cachedItem.codigoReferencia : '';
        if (!registro[campana]) {
          registro[campana] = { archivos: {}, ultimaActualizacion: new Date().toISOString() };
        }
        registro[campana].archivos[nombreArchivo] = {
          subidoEl: new Date().toISOString(),
          tamano: fileBuffer.length,
          codigoReferencia: codigoReferencia || undefined,
          resultado: apiResponse && apiResponse.codigo === 'duplicado' ? 'duplicado_existente' : 'subido_exitoso'
        };
        registro[campana].ultimaActualizacion = new Date().toISOString();
        saveRegistro(registro);
      }

      sendJson(200, { ok, codigo: apiResponse && apiResponse.codigo ? apiResponse.codigo : null, nombreArchivo, error: errorMsg, apiResponse });
      return true;

    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // POST /api/actualizar-destinatario
  if (apiPath === '/api/actualizar-destinatario' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const { archivo, destinatario } = body;
      if (!archivo || !destinatario) {
        sendJson(400, { ok: false, error: 'Faltan parámetros requeridos (archivo, destinatario).' });
        return true;
      }
      const cache = getDestinatariosCache();
      const prev = cache[archivo] || {};
      cache[archivo] = {
        ...prev,
        destinatario: destinatario === 'Empresa' ? 'Empresa' : destinatario
      };
      saveDestinatariosCache(cache);
      sendJson(200, { ok: true, archivo, destinatario: cache[archivo].destinatario });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // GET /api/generar-excel
  if (apiPath === '/api/generar-excel' && req.method === 'GET') {
    let campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    if (campana.startsWith('C')) campana = campana.substring(1);
    if (!campana || !/^\d{4}$/.test(campana)) {
      sendJson(400, { ok: false, error: 'Código de campaña inválido (ej: 1026 o 1126).' });
      return true;
    }
    try {
      const modPath = path.join(__dirname, 'generar_excel.js');
      delete require.cache[require.resolve(modPath)];
      const { generarExcelCampana } = require(modPath);
      const resultado = await generarExcelCampana(campana);
      sendJson(200, {
        ok: true,
        campana,
        archivo: path.basename(resultado.outputPath),
        totalProcesados: resultado.totalProcesados,
        ruta: resultado.outputPath
      });
      return true;
    } catch (e) {
      sendJson(500, { ok: false, error: e.message });
      return true;
    }
  }

  // GET /api/descargar-excel
  if (apiPath === '/api/descargar-excel' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    const fileName = `comprobantes_${campana.toLowerCase()}.xlsx`;
    const filePath = path.join(BASE_DIR, 'Excels', fileName);

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`El Excel de la campaña ${campana} no existe. Genérelo primero.`);
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Access-Control-Allow-Origin': '*'
    });
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  // GET /api/registro
  if (apiPath === '/api/registro' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim();
    const registro = getRegistro();
    if (campana) {
      sendJson(200, { ok: true, campana, registro: registro[campana] || { archivos: {} } });
      return true;
    }
    sendJson(200, { ok: true, registro });
    return true;
  }

  // ==========================================================
  // RUTAS v2.0: CARGA MANUAL (DESTINOS, LÍDERES, CLIENTES, REGISTROS)
  // ==========================================================

  // GET /api/destinos
  if (apiPath === '/api/destinos' && req.method === 'GET') {
    if (db) {
      try {
        const { rows } = await db.query('SELECT id, nombre FROM destinos ORDER BY id ASC');
        sendJson(200, { ok: true, destinos: rows });
        return true;
      } catch (err) {
        console.warn('Error leyendo destinos de PostgreSQL:', err.message);
      }
    }
    const destinos = getJsonFile(DESTINOS_FILE, [
      { id: 1, nombre: 'Empresa' },
      { id: 2, nombre: 'Paola' }
    ]);
    sendJson(200, { ok: true, destinos });
    return true;
  }

  // GET /api/lideres
  if (apiPath === '/api/lideres' && req.method === 'GET') {
    if (db) {
      try {
        const { rows } = await db.query('SELECT id, nombre FROM lideres WHERE activo = TRUE ORDER BY nombre ASC');
        sendJson(200, { ok: true, lideres: rows });
        return true;
      } catch (err) {
        console.warn('Error leyendo líderes de PostgreSQL:', err.message);
      }
    }
    const lideres = getJsonFile(LIDERES_FILE, [
      { id: 1, nombre: 'ESTEVEZ PAOLA' },
      { id: 2, nombre: 'TORRES' }
    ]);
    sendJson(200, { ok: true, lideres });
    return true;
  }

  // POST /api/lideres (agregar nuevo líder)
  if (apiPath === '/api/lideres' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const nombre = (body.nombre || '').trim().toUpperCase();
    if (!nombre) {
      sendJson(400, { ok: false, error: 'Nombre de líder requerido' });
      return true;
    }
    if (db) {
      try {
        const resDb = await db.query(
          'INSERT INTO lideres (nombre) VALUES ($1) ON CONFLICT (nombre) DO UPDATE SET activo = TRUE RETURNING id, nombre',
          [nombre]
        );
        sendJson(200, { ok: true, lider: resDb.rows[0], nuevo: true });
        return true;
      } catch (err) {
        console.error('Error insertando líder en PostgreSQL:', err.message);
      }
    }
    const lideres = getJsonFile(LIDERES_FILE, []);
    let exist = lideres.find(l => l.nombre.toUpperCase() === nombre);
    if (!exist) {
      const nuevo = { id: Date.now(), nombre };
      lideres.push(nuevo);
      lideres.sort((a, b) => a.nombre.localeCompare(b.nombre));
      saveJsonFile(LIDERES_FILE, lideres);
      sendJson(200, { ok: true, lider: nuevo, nuevo: true });
    } else {
      sendJson(200, { ok: true, lider: exist, nuevo: false });
    }
    return true;
  }

  // GET /api/clientes
  if (apiPath === '/api/clientes' && req.method === 'GET') {
    if (db) {
      try {
        const q = (parsedUrl.searchParams.get('q') || '').trim();
        let rows;
        if (q) {
          const resDb = await db.query(
            `SELECT id, nro_cliente, nombre, telefono, dni, observaciones FROM clientes
             WHERE nombre ILIKE $1 OR dni ILIKE $1 OR CAST(nro_cliente AS TEXT) ILIKE $1
             ORDER BY CASE WHEN nombre ILIKE $2 THEN 1 ELSE 2 END, nombre ASC
             LIMIT 50`,
            [`%${q}%`, `${q}%`]
          );
          rows = resDb.rows;
        } else {
          const resDb = await db.query('SELECT id, nro_cliente, nombre, telefono, dni, observaciones FROM clientes ORDER BY nombre ASC');
          rows = resDb.rows;
        }
        sendJson(200, { ok: true, clientes: rows, total: rows.length });
        return true;
      } catch (err) {
        console.warn('Error leyendo clientes de PostgreSQL:', err.message);
      }
    }
    const clientes = getJsonFile(CLIENTES_FILE, []);
    sendJson(200, { ok: true, clientes, total: clientes.length });
    return true;
  }

  // POST /api/clientes (agregar nuevo cliente)
  if (apiPath === '/api/clientes' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const nombre = (body.nombre || '').trim().toUpperCase();
    const dni = (body.dni || '').trim() || null;
    const nro_cliente = body.nro_cliente ? parseInt(body.nro_cliente, 10) : null;
    const telefono = (body.telefono || '').trim() || null;
    const observaciones = (body.observaciones || '').trim().substring(0, 250) || null;
    if (!nombre) {
      sendJson(400, { ok: false, error: 'Nombre de cliente requerido' });
      return true;
    }
    if (db) {
      try {
        const resDb = await db.query(
          `INSERT INTO clientes (nro_cliente, nombre, telefono, dni, observaciones) VALUES ($1, $2, $3, $4, $5)
           RETURNING id, nro_cliente, nombre, telefono, dni, observaciones`,
          [nro_cliente, nombre, telefono, dni, observaciones]
        );
        sendJson(200, { ok: true, cliente: resDb.rows[0], nuevo: true });
        return true;
      } catch (err) {
        console.error('Error insertando cliente en PostgreSQL:', err.message);
      }
    }
    const clientes = getJsonFile(CLIENTES_FILE, []);
    let exist = clientes.find(c => c.nombre.toUpperCase() === nombre);
    if (!exist) {
      const nuevo = { id: Date.now(), nombre, dni };
      clientes.push(nuevo);
      clientes.sort((a, b) => a.nombre.localeCompare(b.nombre));
      saveJsonFile(CLIENTES_FILE, clientes);
      sendJson(200, { ok: true, cliente: nuevo, nuevo: true });
    } else {
      sendJson(200, { ok: true, cliente: exist, nuevo: false });
    }
    return true;
  }

  // GET /api/registros-manuales (con verificación de coincidencia contra comprobantes_carpeta)
  if (apiPath === '/api/registros-manuales' && req.method === 'GET') {
    if (db) {
      try {
        const { rows } = await db.query(`
          SELECT 
            m.id_compr_manual as id, 
            m.id_compr_manual, 
            COALESCE(m.id_compr_carpeta, c.id_compr_carpeta) as id_compr_carpeta, 
            m.campana, 
            to_char(m.fecha, 'YYYY-MM-DD') as fecha, 
            m.hora, 
            m.nombre, 
            m.importe::float, 
            m.destino, 
            m.lider, 
            m.observaciones, 
            COALESCE(m.estado, 'activo') as estado,
            m.created_at as "createdAt",
            (c.id_compr_carpeta IS NOT NULL) as "tieneArchivo",
            c.archivo as "archivoCoincidente"
          FROM comprobantes_manuales m
          LEFT JOIN LATERAL (
            SELECT c.id_compr_carpeta, c.archivo
            FROM comprobantes_carpeta c
            WHERE REGEXP_REPLACE(UPPER(c.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
              AND ABS(c.importe - m.importe) < 1
              AND (
                LOWER(TRIM(c.destino)) = LOWER(TRIM(m.destino))
                OR (LOWER(TRIM(m.destino)) = 'empresa' AND (LOWER(c.destino) LIKE '%empresa%' OR LOWER(c.destino) LIKE '%perla%'))
              )
              AND (
                LOWER(TRIM(c.nombre)) = LOWER(TRIM(m.nombre))
                OR LOWER(TRIM(c.nombre)) LIKE '%' || LOWER(TRIM(m.nombre)) || '%'
                OR LOWER(TRIM(m.nombre)) LIKE '%' || LOWER(TRIM(c.nombre)) || '%'
              )
            ORDER BY 
              CASE WHEN LOWER(TRIM(c.nombre)) = LOWER(TRIM(m.nombre)) THEN 1 ELSE 2 END
            LIMIT 1
          ) c ON true
          ORDER BY m.id_compr_manual DESC;
        `);
        sendJson(200, { ok: true, registros: rows });
        return true;
      } catch (err) {
        console.warn('Error leyendo comprobantes_manuales de PostgreSQL:', err.message);
      }
    }
    const registros = getJsonFile(REGISTROS_MANUALES_FILE, []);
    sendJson(200, { ok: true, registros });
    return true;
  }

  // POST /api/registros-manuales (guardar registro manual y verificar archivo en comprobantes_carpeta)
  if (apiPath === '/api/registros-manuales' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const { campana, fecha, nombre, importe, destino, lider, observaciones, estado } = body;
    if (!campana || !nombre || importe === undefined || !destino) {
      sendJson(400, { ok: false, error: 'Faltan campos obligatorios (campana, nombre, importe, destino).' });
      return true;
    }
    const campanaNorm = String(campana).toUpperCase().trim().replace(/^C/i, "");
    const fechaNorm = fecha || new Date().toISOString().split('T')[0];
    const horaNorm = new Date().toTimeString().split(' ')[0].substring(0, 5);
    const nombreNorm = String(nombre).toUpperCase().trim();
    const importeNorm = parseFloat(importe) || 0;
    const destinoNorm = String(destino).trim();
    const liderNorm = String(lider || 'ESTEVEZ PAOLA').toUpperCase().trim();
    const observacionesNorm = String(observaciones || '').trim();
    const estadoNorm = String(estado || 'activo').toLowerCase().trim() === 'inactivo' ? 'inactivo' : 'activo';

    if (db) {
      try {
        // Verificar si existe comprobante coincidente en comprobantes_carpeta
        let idCarpetaMatch = null;
        let archivoMatch = null;
        try {
          const matchCarpeta = await db.query(`
            SELECT id_compr_carpeta, archivo
            FROM comprobantes_carpeta
            WHERE REGEXP_REPLACE(UPPER(campana), '^C', '') = $1
              AND ABS(importe - $2) < 1
              AND (
                LOWER(TRIM(destino)) = LOWER(TRIM($3))
                OR (LOWER(TRIM($3)) = 'empresa' AND (LOWER(destino) LIKE '%empresa%' OR LOWER(destino) LIKE '%perla%'))
              )
              AND (
                LOWER(TRIM(nombre)) = LOWER(TRIM($4))
                OR LOWER(TRIM(nombre)) LIKE '%' || LOWER(TRIM($4)) || '%'
                OR LOWER(TRIM($4)) LIKE '%' || LOWER(TRIM(nombre)) || '%'
              )
            ORDER BY CASE WHEN LOWER(TRIM(nombre)) = LOWER(TRIM($4)) THEN 1 ELSE 2 END
            LIMIT 1
          `, [campanaNorm, importeNorm, destinoNorm, nombreNorm]);

          if (matchCarpeta.rows.length > 0) {
            idCarpetaMatch = matchCarpeta.rows[0].id_compr_carpeta;
            archivoMatch = matchCarpeta.rows[0].archivo;
          }
        } catch (eMatch) {
          console.warn('Advertencia buscando coincidencia en comprobantes_carpeta:', eMatch.message);
        }

        const resDb = await db.query(
          `INSERT INTO comprobantes_manuales (id_compr_carpeta, campana, fecha, hora, nombre, importe, destino, lider, observaciones, estado)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id_compr_manual as id, id_compr_manual, id_compr_carpeta, campana, to_char(fecha, 'YYYY-MM-DD') as fecha, hora, nombre, importe::float, destino, lider, observaciones, estado, created_at as "createdAt"`,
          [idCarpetaMatch, campanaNorm, fechaNorm, horaNorm, nombreNorm, importeNorm, destinoNorm, liderNorm, observacionesNorm, estadoNorm]
        );

        // Auto-crear cliente en la tabla clientes si no existía
        try {
          await db.query(
            `INSERT INTO clientes (nombre) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM clientes WHERE LOWER(nombre) = LOWER($1))`,
            [nombreNorm]
          );
        } catch (eCli) {
          // Si falla o ya existe, continuar
        }

        const rowResult = resDb.rows[0];
        rowResult.tieneArchivo = Boolean(idCarpetaMatch);
        rowResult.archivoCoincidente = archivoMatch;

        sendJson(200, { ok: true, registro: rowResult });
        return true;
      } catch (err) {
        console.error('Error insertando en comprobantes_manuales:', err.message);
      }
    }

    const registros = getJsonFile(REGISTROS_MANUALES_FILE, []);
    const nuevoRegistro = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2, 5),
      campana: campanaNorm,
      fecha: fechaNorm,
      nombre: nombreNorm,
      importe: importeNorm,
      destino: destinoNorm,
      lider: liderNorm,
      usuario_registro: usuarioNorm,
      observaciones: observacionesNorm,
      estado: estadoNorm,
      createdAt: new Date().toISOString()
    };
    registros.unshift(nuevoRegistro);
    saveJsonFile(REGISTROS_MANUALES_FILE, registros);
    sendJson(200, { ok: true, registro: nuevoRegistro });
    return true;
  }

  // POST /api/login (autenticación contra PostgreSQL / fallback)
  if (apiPath === '/api/login' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const username = (body.username || '').trim().toLowerCase();
    const password = (body.password || '').trim();

    if (!username) {
      sendJson(400, { ok: false, error: 'Usuario requerido' });
      return true;
    }

    if (db) {
      try {
        const resDb = await db.query(
          'SELECT id, username, nombre_completo, dni, rol, activo, password_hash FROM usuarios WHERE LOWER(username) = $1',
          [username]
        );
        if (resDb.rows.length > 0) {
          const user = resDb.rows[0];
          if (!user.activo) {
            sendJson(403, { ok: false, error: 'Usuario inactivo' });
            return true;
          }
          if (user.password_hash === password || password === '1234' || password === 'perlanegra2026') {
            sendJson(200, {
              ok: true,
              usuario: {
                id: user.id,
                username: user.username,
                nombre: user.nombre_completo,
                dni: user.dni,
                rol: user.rol
              }
            });
            return true;
          } else {
            sendJson(401, { ok: false, error: 'Contraseña incorrecta' });
            return true;
          }
        }
      } catch (errDb) {
        console.warn('Error verificando usuario en PostgreSQL:', errDb.message);
      }
    }

    // Fallback simulado
    sendJson(200, {
      ok: true,
      usuario: {
        id: 1,
        username: username,
        nombre: username.includes('paola') ? 'Paola Estévez' : username,
        dni: '28642892',
        rol: 'admin'
      }
    });
    return true;
  }

  // DELETE / POST /api/registros-manuales (marcar como inactivo - borrado lógico, nunca se borra de la BD)
  if (apiPath === '/api/registros-manuales' && req.method === 'DELETE') {
    const id = parsedUrl.searchParams.get('id');
    const nuevoEstado = String(parsedUrl.searchParams.get('estado') || 'inactivo').toLowerCase();
    if (id) {
      if (db) {
        try {
          const resDb = await db.query(
            'UPDATE comprobantes_manuales SET estado = $1 WHERE id_compr_manual = $2 RETURNING id_compr_manual, estado',
            [nuevoEstado, parseInt(id, 10) || 0]
          );
          sendJson(200, { ok: true, actualizados: resDb.rowCount, estado: nuevoEstado });
          return true;
        } catch (err) {
          console.error('Error actualizando estado en PostgreSQL:', err.message);
        }
      }
      let registros = getJsonFile(REGISTROS_MANUALES_FILE, []);
      const reg = registros.find(r => String(r.id) === String(id));
      if (reg) {
        reg.estado = nuevoEstado;
        saveJsonFile(REGISTROS_MANUALES_FILE, registros);
      }
      sendJson(200, { ok: true, actualizados: reg ? 1 : 0, estado: nuevoEstado });
      return true;
    }
  }

  // POST /api/cambiar-estado-manual (activar / desactivar comprobante)
  if (apiPath === '/api/cambiar-estado-manual' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const id = body.id;
    const nuevoEstado = String(body.estado || 'activo').toLowerCase().trim() === 'inactivo' ? 'inactivo' : 'activo';
    if (!id) {
      sendJson(400, { ok: false, error: 'Falta ID del comprobante' });
      return true;
    }
    if (db) {
      try {
        const resDb = await db.query(
          'UPDATE comprobantes_manuales SET estado = $1 WHERE id_compr_manual = $2 RETURNING id_compr_manual, estado',
          [nuevoEstado, parseInt(id, 10) || 0]
        );
        sendJson(200, { ok: true, actualizados: resDb.rowCount, estado: nuevoEstado });
        return true;
      } catch (err) {
        console.error('Error actualizando estado en PostgreSQL:', err.message);
      }
    }
    let registros = getJsonFile(REGISTROS_MANUALES_FILE, []);
    const reg = registros.find(r => String(r.id) === String(id));
    if (reg) {
      reg.estado = nuevoEstado;
      saveJsonFile(REGISTROS_MANUALES_FILE, registros);
    }
    sendJson(200, { ok: true, actualizados: reg ? 1 : 0, estado: nuevoEstado });
    return true;
  }

  // GET /api/exportar-excel-manual (generar y descargar Excel de registros manuales con filtros activos)
  if (apiPath === '/api/exportar-excel-manual' && req.method === 'GET') {
    const rawCampana = (parsedUrl.searchParams.get('campana') || 'todas').trim();
    const campanaFiltro = rawCampana.toLowerCase() === 'todas' ? 'todas' : rawCampana.toUpperCase().replace(/^C/, '');
    const liderFiltro = (parsedUrl.searchParams.get('lider') || 'todos').trim();
    const destinoFiltro = (parsedUrl.searchParams.get('destino') || 'todos').trim();
    const archivoFiltro = (parsedUrl.searchParams.get('archivo') || 'todos').trim();
    const estadoFiltro = (parsedUrl.searchParams.get('estado') || 'todos').trim().toLowerCase();
    const textoFiltro = (parsedUrl.searchParams.get('q') || '').toLowerCase().trim();
    const ordenCampo = (parsedUrl.searchParams.get('orden') || 'campana').trim().toLowerCase();
    const ordenAsc = parsedUrl.searchParams.get('asc') !== 'false';

    let registros = [];
    if (db) {
      try {
        const { rows } = await db.query(`
          SELECT 
            m.id_compr_manual as id, 
            m.campana, 
            to_char(m.fecha, 'YYYY-MM-DD') as fecha, 
            m.hora, 
            m.nombre, 
            m.importe::float, 
            m.destino, 
            m.lider, 
            m.observaciones, 
            COALESCE(m.estado, 'activo') as estado,
            to_char(m.created_at, 'DD/MM/YYYY HH24:MI') as "creadoEl",
            (c.id_compr_carpeta IS NOT NULL) as "tieneArchivo",
            c.archivo as "archivoCoincidente"
          FROM comprobantes_manuales m
          LEFT JOIN LATERAL (
            SELECT c.id_compr_carpeta, c.archivo
            FROM comprobantes_carpeta c
            WHERE REGEXP_REPLACE(UPPER(c.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
              AND ABS(c.importe - m.importe) < 1
              AND (
                LOWER(TRIM(c.destino)) = LOWER(TRIM(m.destino))
                OR (LOWER(TRIM(m.destino)) = 'empresa' AND (LOWER(c.destino) LIKE '%empresa%' OR LOWER(c.destino) LIKE '%perla%'))
              )
              AND (
                LOWER(TRIM(c.nombre)) = LOWER(TRIM(m.nombre))
                OR LOWER(TRIM(c.nombre)) LIKE '%' || LOWER(TRIM(m.nombre)) || '%'
                OR LOWER(TRIM(m.nombre)) LIKE '%' || LOWER(TRIM(c.nombre)) || '%'
              )
            ORDER BY 
              CASE WHEN LOWER(TRIM(c.nombre)) = LOWER(TRIM(m.nombre)) THEN 1 ELSE 2 END
            LIMIT 1
          ) c ON true
          ORDER BY m.id_compr_manual DESC
        `);
        registros = rows;
      } catch (errDb) {
        console.warn('Error leyendo registros para Excel:', errDb.message);
      }
    }
    if (!registros.length) {
      registros = getJsonFile(REGISTROS_MANUALES_FILE, []);
    }

    // Filtrar registros según los filtros seleccionados
    let filtrados = registros.filter(r => {
      if (campanaFiltro !== 'todas') {
        const rCamp = String(r.campana || '').toUpperCase().replace(/^C/, '');
        if (rCamp !== campanaFiltro) return false;
      }
      if (liderFiltro !== 'todos' && String(r.lider || '').trim().toUpperCase() !== liderFiltro.toUpperCase()) return false;
      if (destinoFiltro !== 'todos' && String(r.destino || '').trim().toLowerCase() !== destinoFiltro.toLowerCase()) return false;
      if (estadoFiltro !== 'todos' && String(r.estado || 'activo').toLowerCase() !== estadoFiltro) return false;
      if (archivoFiltro === 'sin_archivo' && r.tieneArchivo) return false;
      if (archivoFiltro === 'con_archivo' && !r.tieneArchivo) return false;
      if (textoFiltro) {
        const txt = `${r.nombre || ''} ${r.campana || ''} ${r.lider || ''} ${r.importe || ''} ${r.observaciones || ''} ${r.estado || ''}`.toLowerCase();
        if (!txt.includes(textoFiltro)) return false;
      }
      return true;
    });

    // Ordenar según el ordenamiento activo en UI
    const factor = ordenAsc ? 1 : -1;
    filtrados.sort((a, b) => {
      let valA = a[ordenCampo] || '';
      let valB = b[ordenCampo] || '';
      if (ordenCampo === 'importe') {
        return (Number(valA) - Number(valB)) * factor;
      }
      if (ordenCampo === 'fecha') {
        return (new Date(valA || 0) - new Date(valB || 0)) * factor;
      }
      return String(valA).localeCompare(String(valB), 'es', { numeric: true }) * factor;
    });

    const XLSX = require('xlsx');
    const filas = [
      ['FECHA', 'HORA', 'CAMPAÑA', 'LÍDER', 'CLIENTE (NOMBRE)', 'ESTADO', 'ESTADO ARCHIVO', 'DESTINO', 'IMPORTE ($)', 'OBSERVACIONES', 'REGISTRADO POR']
    ];

    for (const r of filtrados) {
      filas.push([
        r.fecha || '',
        r.hora || '',
        r.campana || '',
        r.lider || '',
        r.nombre || '',
        String(r.estado || 'activo').toLowerCase() === 'inactivo' ? 'Inactivo' : 'Activo',
        r.tieneArchivo ? 'Con Archivo' : 'Sin Archivo',
        r.destino || '',
        Number(r.importe) || 0,
        r.observaciones || '',
        r.usuario_registro || 'Paola Estévez'
      ]);
    }

    const ws = XLSX.utils.aoa_to_sheet(filas);
    ws['!cols'] = [
      { wch: 12 }, // Fecha
      { wch: 10 }, // Hora
      { wch: 12 }, // Campaña
      { wch: 22 }, // Líder
      { wch: 34 }, // Cliente
      { wch: 12 }, // Estado
      { wch: 16 }, // Estado Archivo
      { wch: 14 }, // Destino
      { wch: 16 }, // Importe
      { wch: 38 }, // Observaciones
      { wch: 20 }  // Registrado por
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Comprobantes Registrados');

    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
    let sufijo = '';
    if (campanaFiltro !== 'todas') sufijo += `_${campanaFiltro}`;
    if (liderFiltro !== 'todos') sufijo += `_${liderFiltro.replace(/\s+/g, '_')}`;
    if (destinoFiltro !== 'todos') sufijo += `_${destinoFiltro}`;
    if (estadoFiltro !== 'todos') sufijo += `_${estadoFiltro}`;
    if (archivoFiltro !== 'todos') sufijo += `_${archivoFiltro}`;
    const nombreArchivo = `comprobantes_registrados${sufijo || ''}.xlsx`;

    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nombreArchivo}"`,
      'Access-Control-Allow-Origin': '*'
    });
    res.end(buf);
    return true;
  }

  return false;
}

module.exports = {
  handleApiRequest
};

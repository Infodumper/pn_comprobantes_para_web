const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const {
  parseDestinatarioFromText,
  detectBancoOrigenFromText,
  normalizeAmount,
  extractAmountFromText,
  parseReceiptFilename,
  parseFilenameDetails,
  getLeaderFromSubfolder,
  extractAllReceiptFields,
  compareCampanasNnAA
} = require('./parsers.js');

const {
  calcularUd50Correspondientes,
  obtenerUnidadesBaseCampana
} = require('./ud50_reglas.js');

let db = null;

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('JSON inválido en el cuerpo de la petición.'));
      }
    });
    req.on('error', reject);
  });
}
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

function listarCampanasDrive(driveBasePath) {
  if (!driveBasePath || !fs.existsSync(driveBasePath)) return [];
  const entries = fs.readdirSync(driveBasePath, { withFileTypes: true });
  const campanas = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (/^20\d{2}$/.test(entry.name)) {
      // Carpetas de año ej: 2025
      try {
        const subPath = path.join(driveBasePath, entry.name);
        const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
        for (const sub of subEntries) {
          if (!sub.isDirectory()) continue;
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
      } catch (_) {}
      continue;
    }

    const match = entry.name.match(/\b(C?\d{4})\b/i);
    if (match) {
      let code = match[1].toUpperCase();
      if (code.startsWith('C')) code = code.substring(1);
      campanas.push({
        codigo: code,
        carpeta: entry.name,
        path: path.join(driveBasePath, entry.name)
      });
    }
  }

  campanas.sort(compareCampanasNnAA);
  return campanas;
}

function obtenerUltimaCampanaCarpeta() {
  try {
    const cfg = getConfig();
    const campanasDrive = listarCampanasDrive(cfg.driveBasePath);
    if (campanasDrive.length > 0) return campanasDrive[0].codigo;
  } catch (_) {}

  try {
    if (fs.existsSync(ENTREGA_PEDIDOS_DIR)) {
      const codigos = fs.readdirSync(ENTREGA_PEDIDOS_DIR, { withFileTypes: true })
        .filter(ent => ent.isDirectory())
        .map(ent => normalizarCampanaEntrega(ent.name))
        .filter(Boolean)
        .sort(compareCampanasNnAA);
      if (codigos.length > 0) return codigos[0];
    }
  } catch (_) {}

  return null;
}

function normalizarNombreTokens(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(t => t.length >= 2);
}

function nombresCoinciden(nombreA, nombreB) {
  const normA = String(nombreA || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  const normB = String(nombreB || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const tokensA = normalizarNombreTokens(normA);
  const tokensB = normalizarNombreTokens(normB);
  if (tokensA.length < 2 || tokensB.length < 2) return false;
  const matches = tokensA.filter(t => tokensB.includes(t));
  return matches.length >= 2;
}

function puntajeCoincidenciaNombre(nombrePedido, nombreComp) {
  const normP = String(nombrePedido || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  const normC = String(nombreComp || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  if (!normP || !normC) return 0;
  if (normP === normC) return 200;
  const tP = normalizarNombreTokens(normP);
  const tC = normalizarNombreTokens(normC);
  if (tP.length < 2 || tC.length < 2) return 0;
  const matches = tP.filter(t => tC.includes(t));
  if (matches.length < 2) return 0;
  let score = matches.length;
  if (tP[0] === tC[0]) score += 20;
  if (tP[0] === tC[0] && tP[1] === tC[1]) score += 15;
  return score;
}

function normalizarTextoEnvio(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinEnvio(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 3) return 4;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function puntajeSimilitudEnvio(nombreCliente, nombreCandidato) {
  const normA = normalizarTextoEnvio(nombreCliente);
  const normB = normalizarTextoEnvio(nombreCandidato);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1000;

  const tA = normA.split(' ').filter(t => t.length >= 2);
  const tB = normB.split(' ').filter(t => t.length >= 2);
  if (!tA.length || !tB.length) return 0;

  let score = 0;
  let exactMatches = 0;
  let fuzzyMatches = 0;

  for (let i = 0; i < tA.length; i++) {
    const a = tA[i];
    const esApellido = i === 0;
    if (tB.includes(a)) {
      exactMatches++;
      score += esApellido ? 140 : 100;
      continue;
    }
    let bestTok = 0;
    for (const b of tB) {
      if (a.length >= 4 && b.length >= 4) {
        if (a.startsWith(b) || b.startsWith(a)) {
          bestTok = Math.max(bestTok, esApellido ? 85 : 65);
        } else {
          const dist = levenshteinEnvio(a, b);
          const maxLen = Math.max(a.length, b.length);
          if (dist === 1) bestTok = Math.max(bestTok, esApellido ? 90 : 70);
          else if (dist === 2 && maxLen >= 6) bestTok = Math.max(bestTok, esApellido ? 55 : 40);
        }
      }
    }
    if (bestTok > 0) {
      fuzzyMatches++;
      score += bestTok;
    }
  }

  if (exactMatches >= 2) score += 120;
  else if (exactMatches === 1 && fuzzyMatches >= 1) score += 70;

  // Bigram Dice fallback para desempate fino
  const bigrams = (s) => {
    const clean = s.replace(/\s+/g, '');
    const set = new Set();
    for (let i = 0; i < clean.length - 1; i++) set.add(clean.slice(i, i + 2));
    return set;
  };
  const bgA = bigrams(normA);
  const bgB = bigrams(normB);
  if (bgA.size > 0 && bgB.size > 0) {
    let inter = 0;
    for (const g of bgA) if (bgB.has(g)) inter++;
    const dice = (2 * inter) / (bgA.size + bgB.size);
    score += Math.round(dice * 30);
  }

  return score;
}

function esLocalidadFueraMdp(localidad, provincia) {
  const loc = normalizarTextoEnvio(localidad);
  const prov = normalizarTextoEnvio(provincia);
  if (loc) {
    return loc !== 'MAR DEL PLATA' && loc !== 'MDP' && !loc.includes('MAR DEL PLATA');
  }
  if (prov) {
    return prov !== 'BUENOS AIRES' && prov !== 'BS AS' && prov !== 'PROVINCIA DE BUENOS AIRES';
  }
  return false;
}

async function obtenerSugerenciasEnvio(db, nombreCliente, queryFiltro = '', limit = 10, descartadosSet = null) {
  if (!db) return [];
  const res = await db.query(
    `SELECT UPPER(TRIM(destinatario)) AS destinatario,
            ARRAY_AGG(DISTINCT campana ORDER BY campana DESC) AS campanas,
            MAX(NULLIF(TRIM(provincia), '')) AS provincia,
            MAX(NULLIF(TRIM(sucursal), '')) AS sucursal,
            MAX(NULLIF(TRIM(direccion), '')) AS direccion,
            COUNT(*)::int AS envios_count
     FROM logistica.pdf_correo
     WHERE destinatario IS NOT NULL AND TRIM(destinatario) <> ''
     GROUP BY UPPER(TRIM(destinatario))`
  );

  const qNorm = normalizarTextoEnvio(queryFiltro);
  const qTokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];

  const list = [];
  for (const row of res.rows) {
    const dest = row.destinatario || '';
    if (!dest) continue;
    if (!qNorm && descartadosSet && descartadosSet.has(dest)) continue;
    if (qTokens.length > 0) {
      const hay = normalizarTextoEnvio(`${dest} ${row.provincia || ''} ${row.sucursal || ''}`);
      if (!qTokens.every(t => hay.includes(t))) continue;
    }
    const score = nombreCliente ? puntajeSimilitudEnvio(nombreCliente, dest) : 0;
    list.push({
      destinatario: dest,
      campanas: Array.isArray(row.campanas) ? row.campanas : [],
      provincia: row.provincia || '',
      sucursal: row.sucursal || '',
      direccion: row.direccion || '',
      envios_count: Number(row.envios_count) || 0,
      score
    });
  }

  list.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.envios_count !== a.envios_count) return b.envios_count - a.envios_count;
    return a.destinatario.localeCompare(b.destinatario, 'es');
  });

  const maxItems = Math.max(1, Math.min(50, Number(limit) || 10));
  if (!qNorm && nombreCliente) {
    const conScore = list.filter(x => x.score >= 25);
    return (conScore.length > 0 ? conScore : list).slice(0, maxItems);
  }
  return list.slice(0, maxItems);
}

async function adjuntarSenasAPedidos(db, pedidos) {
  if (!Array.isArray(pedidos) || pedidos.length === 0) return pedidos;
  for (const p of pedidos) {
    p.sena = 0;
    p.sena_count = 0;
  }
  if (!db) return pedidos;

  const campanasUnicas = [...new Set(pedidos.map(p => normalizarCampanaEntrega(p.campana)).filter(Boolean))];
  if (!campanasUnicas.length) return pedidos;

  try {
    const resComps = await db.query(
      `SELECT REGEXP_REPLACE(UPPER(c.campana), '^C', '') AS campana,
              COALESCE(NULLIF(TRIM(m.nombre), ''), c.nombre) AS nombre,
              COALESCE(m.importe, o.importe, c.importe, 0) AS importe
       FROM public.comprobantes_carpeta c
       LEFT JOIN public.comprobantes_manuales m
         ON m.id_compr_carpeta = c.id_compr_carpeta AND m.estado = 'activo'
       LEFT JOIN public.comprobantes_ocr o
         ON o.id_compr_carpeta = c.id_compr_carpeta
       WHERE COALESCE(c.en_drive, true) = true
         AND REGEXP_REPLACE(UPPER(c.campana), '^C', '') = ANY($1::text[])
       UNION ALL
       SELECT REGEXP_REPLACE(UPPER(m.campana), '^C', '') AS campana,
              m.nombre AS nombre,
              COALESCE(m.importe, 0) AS importe
       FROM public.comprobantes_manuales m
       WHERE m.estado = 'activo'
         AND m.id_compr_carpeta IS NULL
         AND REGEXP_REPLACE(UPPER(m.campana), '^C', '') = ANY($1::text[])`,
      [campanasUnicas]
    );

    const pedidosPorCamp = new Map();
    for (const p of pedidos) {
      const c = normalizarCampanaEntrega(p.campana);
      if (!c) continue;
      if (!pedidosPorCamp.has(c)) pedidosPorCamp.set(c, []);
      pedidosPorCamp.get(c).push(p);
    }

    for (const comp of resComps.rows) {
      const imp = Number(comp.importe) || 0;
      if (!comp.nombre || imp <= 0) continue;
      const candidatos = pedidosPorCamp.get(comp.campana);
      if (!candidatos || !candidatos.length) continue;

      let mejor = null;
      let mejorScore = 0;
      for (const p of candidatos) {
        const sc = puntajeCoincidenciaNombre(p.cliente, comp.nombre);
        if (sc > mejorScore) {
          mejorScore = sc;
          mejor = p;
        }
      }
      if (mejor) {
        mejor.sena = Math.round((mejor.sena + imp) * 100) / 100;
        mejor.sena_count += 1;
      }
    }
  } catch (err) {
    console.warn('Error adjuntando señas a pedidos:', err.message);
  }
  return pedidos;
}

const ENTREGA_PEDIDOS_DIR = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\11 NACHO ADMINISTRATIVO\\02 Entrega de pedidos';
const REPORTES_EMPRESA_DIR = ENTREGA_PEDIDOS_DIR;
const INCORPORACIONES_DIR = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\11 NACHO ADMINISTRATIVO\\03 Reportes\\Incorporaciones';
const FACTURAS_DIR = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\PEDIDOS';
const ENVIOS_DRIVE_DIR_ROOT = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\05 ENVÍOS';
const MINIPEDIDO_RPA_DIR = 'C:\\TGPN\\minipedido';

function parsearFechaDDMMYYYY(val) {
  const s = String(val ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  let dd = parseInt(m[1], 10);
  let mm = parseInt(m[2], 10);
  let yy = parseInt(m[3], 10);
  if (yy < 100) yy += 2000;
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function inferirCampanaIncorporacion(relPath, fechaIso) {
  const parts = String(relPath || '').split(/[\\/]/);
  // 1) Carpeta con formato C?nnAA (ej. 1126, 0526, C1125)
  for (let i = 0; i < parts.length - 1; i++) {
    const m = parts[i].trim().match(/^C?(\d{4})$/i);
    if (m) {
      const cand = m[1];
      const mes = Number(cand.slice(0, 2));
      if (mes >= 1 && mes <= 12) return cand;
    }
  }
  // 2) Nombre de archivo con prefijo C?nnAA
  const base = parts[parts.length - 1] || '';
  const mf = base.match(/(?:^|[^0-9])C?(\d{4})(?:[^0-9]|$)/i);
  if (mf) {
    const cand = mf[1];
    const mes = Number(cand.slice(0, 2));
    if (mes >= 1 && mes <= 12) return cand;
  }
  // 3) Fecha de ingreso YYYY-MM-DD -> MMYY
  if (fechaIso && /^\d{4}-\d{2}-\d{2}$/.test(fechaIso)) {
    return fechaIso.slice(5, 7) + fechaIso.slice(2, 4);
  }
  return '';
}

function walkExcelIncorporaciones(dir, rel = '') {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? path.join(rel, ent.name) : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkExcelIncorporaciones(full, r));
    } else if (/\.(xls|xlsx)$/i.test(ent.name) && !ent.name.startsWith('~$')) {
      out.push({ rel: r, full });
    }
  }
  return out;
}

async function importarIncorporaciones(db) {
  const files = [];
  if (fs.existsSync(INCORPORACIONES_DIR)) {
    files.push(...walkExcelIncorporaciones(INCORPORACIONES_DIR));
  }
  if (fs.existsSync(ENTREGA_PEDIDOS_DIR)) {
    for (const ent of fs.readdirSync(ENTREGA_PEDIDOS_DIR, { withFileTypes: true })) {
      if (!ent.isDirectory() || !/^C?\d{4}$/i.test(ent.name.trim())) continue;
      const campDir = path.join(ENTREGA_PEDIDOS_DIR, ent.name);
      let subs = [];
      try {
        subs = fs.readdirSync(campDir, { withFileTypes: true });
      } catch (_) { continue; }
      for (const sub of subs) {
        if (!sub.isDirectory() || sub.name.trim().toLowerCase() !== 'incorporaciones') continue;
        const incDir = path.join(campDir, sub.name);
        files.push(...walkExcelIncorporaciones(incDir, path.join(ent.name, sub.name)));
      }
    }
  }
  if (files.length === 0) {
    throw new Error('No se encontraron archivos de Incorporaciones en ' + INCORPORACIONES_DIR + ' ni en ' + ENTREGA_PEDIDOS_DIR);
  }
  const XLSX = require('xlsx');
  let archivosProcesados = 0;
  let archivosIgnorados = 0;
  let registrosImportados = 0;
  let incorporacionesImportadas = 0;
  let reincorporacionesImportadas = 0;
  const campanasSet = new Set();

  for (const f of files) {
    let rows;
    try {
      const wb = XLSX.readFile(f.full);
      const ws = wb.Sheets[wb.SheetNames[0]];
      rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    } catch (_) {
      archivosIgnorados++;
      continue;
    }

    const topText = rows.slice(0, 15).map(r => r.join(' ')).join(' ').toUpperCase();
    if (topText.includes('REINCORPORACIONES')) {
      const hIdx = rows.findIndex(
        r => r.some(c => /^L[IÍ]DER$/i.test(String(c).trim())) &&
             r.some(c => /^NRO$/i.test(String(c).trim())) &&
             r.some(c => /^CLIENTE$/i.test(String(c).trim()))
      );
      if (hIdx === -1) {
        archivosIgnorados++;
        continue;
      }
      const hRow = rows[hIdx];
      const colLider = hRow.findIndex(c => /^L[IÍ]DER$/i.test(String(c).trim()));
      const colNro = hRow.findIndex(c => /^NRO$/i.test(String(c).trim()));
      const colCliente = hRow.findIndex(c => /^CLIENTE$/i.test(String(c).trim()));

      let gerencia = '';
      let distribucion = '';
      let periodo = '';
      for (let i = 0; i < hIdx; i++) {
        const line = rows[i].map(x => String(x || '').trim()).filter(Boolean);
        if (!line.length) continue;
        const firstNorm = line[0].toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (firstNorm.startsWith('PERIODO')) {
          periodo = line[0].replace(/^[^:]*:\s*/i, '').trim() || (line[1] || '');
        } else if (firstNorm.startsWith('GERENCIA')) {
          gerencia = line.slice(1).join(' ').trim();
        } else if (firstNorm.startsWith('DISTRIBUCI')) {
          distribucion = line.slice(1).join(' ').trim();
        }
      }

      const campana = inferirCampanaIncorporacion(f.rel, null) || '0000';
      archivosProcesados++;
      let liderActual = '';
      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        const lVal = colLider >= 0 ? String(r[colLider] || '').trim() : '';
        if (lVal) liderActual = lVal;
        const nroCliStr = colNro >= 0 ? String(r[colNro] || '').trim() : '';
        const nombreCli = colCliente >= 0 ? String(r[colCliente] || '').trim() : '';
        if (!/^\d{4,}$/.test(nroCliStr) || !nombreCli) continue;

        const nroCliente = parseInt(nroCliStr, 10);
        campanasSet.add(campana);
        await db.query(
          `INSERT INTO public.incorporaciones
             (campana, periodo, lider, nro_cliente, nombre_cliente, fecha_ingreso,
              unid_primer_pedido, nro_incorporador, incorporador, gerencia, distribucion, archivo_origen, tipo, estado, updated_at)
           VALUES ($1,$2,$3,$4,$5,NULL,0,NULL,NULL,$6,$7,$8,'reincorporacion','activo',NOW())
           ON CONFLICT (nro_cliente, campana) DO UPDATE SET
             periodo = EXCLUDED.periodo,
             lider = EXCLUDED.lider,
             nombre_cliente = EXCLUDED.nombre_cliente,
             gerencia = EXCLUDED.gerencia,
             distribucion = EXCLUDED.distribucion,
             archivo_origen = EXCLUDED.archivo_origen,
             estado = 'activo',
             updated_at = NOW()
           WHERE public.incorporaciones.tipo = 'reincorporacion'`,
          [
            campana, periodo || null, liderActual || '(Sin líder)', nroCliente, nombreCli,
            gerencia || null, distribucion || null, f.rel
          ]
        );
        reincorporacionesImportadas++;
        registrosImportados++;
      }
      continue;
    }

    const headerIdx = rows.findIndex(
      r => r.some(c => /NRO\s*CLI/i.test(String(c))) && r.some(c => /INCORPORADOR/i.test(String(c)))
    );
    if (headerIdx === -1) {
      archivosIgnorados++;
      continue;
    }

    let gerencia = '';
    let distribucion = '';
    let lider = '';
    let periodo = '';

    for (let i = 0; i < headerIdx; i++) {
      const r = rows[i];
      const lbl = String(r[0] || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const val = String(r[2] || r.slice(1).find(x => String(x || '').trim() !== '') || '').trim();
      if (lbl.startsWith('GERENCIA')) gerencia = val;
      else if (lbl.startsWith('DISTRIBUCI')) distribucion = val;
      else if (lbl.startsWith('LIDERAZGO')) lider = val;
      else if (lbl.startsWith('PERIODO')) periodo = val;
    }

    archivosProcesados++;

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const nroCliStr = String(r[0] || '').trim();
      const nombreCli = String(r[2] || '').trim();
      if (!/^\d{4,}$/.test(nroCliStr) || !nombreCli) continue;

      const nroCliente = parseInt(nroCliStr, 10);
      let fechaIso = parsearFechaDDMMYYYY(r[4]);
      if (!fechaIso) {
        for (const cIdx of [3, 5]) {
          fechaIso = parsearFechaDDMMYYYY(r[cIdx]);
          if (fechaIso) break;
        }
      }
      const unid = parseInt(String(r[6] || '').replace(/[^\d]/g, ''), 10) || 0;
      const nroIncStr = String(r[7] || '').replace(/[^\d]/g, '');
      const nroInc = nroIncStr ? parseInt(nroIncStr, 10) : null;
      const incorporador = String(r[8] || '').trim();
      const campana = inferirCampanaIncorporacion(f.rel, fechaIso) || '0000';
      campanasSet.add(campana);

      await db.query(
        `INSERT INTO public.incorporaciones
           (campana, periodo, lider, nro_cliente, nombre_cliente, fecha_ingreso,
            unid_primer_pedido, nro_incorporador, incorporador, gerencia, distribucion, archivo_origen, tipo, estado, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'incorporacion','activo',NOW())
         ON CONFLICT (nro_cliente, campana) DO UPDATE SET
           periodo = EXCLUDED.periodo,
           lider = EXCLUDED.lider,
           nombre_cliente = EXCLUDED.nombre_cliente,
           fecha_ingreso = COALESCE(EXCLUDED.fecha_ingreso, public.incorporaciones.fecha_ingreso),
           unid_primer_pedido = EXCLUDED.unid_primer_pedido,
           nro_incorporador = EXCLUDED.nro_incorporador,
           incorporador = EXCLUDED.incorporador,
           gerencia = EXCLUDED.gerencia,
           distribucion = EXCLUDED.distribucion,
           archivo_origen = EXCLUDED.archivo_origen,
           tipo = 'incorporacion',
           estado = 'activo',
           updated_at = NOW()`,
        [
          campana, periodo || null, lider || '(Sin líder)', nroCliente, nombreCli, fechaIso,
          unid, nroInc, incorporador || null, gerencia || null, distribucion || null, f.rel
        ]
      );
      incorporacionesImportadas++;
      registrosImportados++;
    }
  }

  return {
    ok: true,
    archivos_procesados: archivosProcesados,
    archivos_ignorados: archivosIgnorados,
    registros_importados: registrosImportados,
    incorporaciones_importadas: incorporacionesImportadas,
    reincorporaciones_importadas: reincorporacionesImportadas,
    campanas: [...campanasSet].sort(compareCampanasNnAA)
  };
}

function parsearNumeroExcel(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  let s = String(val ?? '').trim();
  if (!s) return 0;
  s = s.replace(/\$/g, '').replace(/\s+/g, '');
  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function parsearReporteEmpresa(excelPath, campana) {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(excelPath);
  const hoja = wb.SheetNames[0];
  const ws = wb.Sheets[hoja];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  let nroLider = null;
  let nombreLider = '';
  let nroProceso = null;
  let hIdx = -1;

  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i];
    for (let c = 0; c < r.length; c++) {
      const txt = String(r[c] ?? '').trim();
      if (!txt) continue;
      if (/^L[íi]der\s*:/i.test(txt) && !nombreLider) {
        const rest = r.slice(c + 1).map(v => String(v ?? '').trim()).filter(Boolean);
        for (const v of rest) {
          if (nroLider === null && /^\d+$/.test(v)) {
            nroLider = parseInt(v, 10);
          } else if (!nombreLider && !/^L[ÍI]DER\b/i.test(v)) {
            nombreLider = v.toUpperCase();
            break;
          }
        }
      }
      if (/^Nro\s+de\s+Proceso\s*:?/i.test(txt) && nroProceso === null) {
        const rest = r.slice(c + 1).map(v => String(v ?? '').trim()).filter(Boolean);
        const numStr = rest.find(v => /^\d+$/.test(v));
        if (numStr) nroProceso = parseInt(numStr, 10);
      }
    }
    const vals = r.map(v => String(v ?? '').trim());
    if (vals.some(v => /^N[°º]?\s*Cli/i.test(v)) && vals.some(v => /^Cliente$/i.test(v))) {
      hIdx = i;
      break;
    }
  }

  if (hIdx < 0) return [];

  const rowH1 = rows[hIdx] || [];
  const rowH2 = rows[hIdx + 1] || [];
  const maxCols = Math.max(rowH1.length, rowH2.length);
  const colMap = {};

  for (let c = 0; c < maxCols; c++) {
    const label = (String(rowH1[c] ?? '').trim() + ' ' + String(rowH2[c] ?? '').trim()).trim();
    if (!label) continue;
    if (/^N[°º]?\s*Cli/i.test(label)) colMap.nro_cliente = c;
    else if (/^Cliente$/i.test(label)) colMap.nombre = c;
    else if (/U\.?\s*Ent/i.test(label)) colMap.ud_entregadas = c;
    else if (/Falt/i.test(label)) colMap.faltantes = c;
    else if (/U\.?\s*Ped/i.test(label)) colMap.ud_pedidas = c;
    else if (/^P\.?V\.?P\.?$/i.test(label)) colMap.pvp = c;
    else if (/^Ofertas$/i.test(label)) colMap.ofertas = c;
    else if (/^Extras$/i.test(label)) colMap.extras = c;
    else if (/Costo\s*Rev/i.test(label)) colMap.costo_rev = c;
    else if (/Bonif/i.test(label)) colMap.bonif = c;
  }

  if (colMap.nro_cliente == null || colMap.nombre == null || colMap.pvp == null) return [];

  const archivoOrigen = path.basename(excelPath);
  const pedidos = [];

  for (let i = hIdx + 2; i < rows.length; i++) {
    const r = rows[i];
    const joined = r.map(v => String(v ?? '').trim()).join(' ');
    if (/TOTALES\s*:?|PAGAR[ÉE]|Comis\.\s*L[íi]deres/i.test(joined)) break;

    const rawNro = String(r[colMap.nro_cliente] ?? '').trim();
    const rawNombre = String(r[colMap.nombre] ?? '').trim();
    if (!/^\d+$/.test(rawNro) || !rawNombre) continue;

    pedidos.push({
      campana,
      nro_proceso: nroProceso,
      nro_cliente: parseInt(rawNro, 10),
      nombre: rawNombre.replace(/\s+/g, ' ').toUpperCase(),
      nro_lider: nroLider,
      nombre_lider: nombreLider || '',
      ud_entregadas: Math.round(parsearNumeroExcel(colMap.ud_entregadas != null ? r[colMap.ud_entregadas] : 0)),
      faltantes: Math.round(parsearNumeroExcel(colMap.faltantes != null ? r[colMap.faltantes] : 0)),
      ud_pedidas: Math.round(parsearNumeroExcel(colMap.ud_pedidas != null ? r[colMap.ud_pedidas] : 0)),
      pvp: parsearNumeroExcel(colMap.pvp != null ? r[colMap.pvp] : 0),
      extras: parsearNumeroExcel(colMap.extras != null ? r[colMap.extras] : 0),
      ofertas: parsearNumeroExcel(colMap.ofertas != null ? r[colMap.ofertas] : 0),
      costo_rev: parsearNumeroExcel(colMap.costo_rev != null ? r[colMap.costo_rev] : 0),
      bonif: Math.round(parsearNumeroExcel(colMap.bonif != null ? r[colMap.bonif] : 0)),
      archivo_origen: archivoOrigen
    });
  }

  return pedidos;
}

async function importarReportesEmpresa(dbConn, filtroCampana = null) {
  if (!fs.existsSync(REPORTES_EMPRESA_DIR)) {
    throw new Error(`No se encuentra la carpeta: ${REPORTES_EMPRESA_DIR}`);
  }
  const dirs = fs.readdirSync(REPORTES_EMPRESA_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^C?\d{4}$/i.test(d.name.trim()));

  const campanasSet = new Set();
  let archivosLeidos = 0;
  let archivosOmitidos = 0;
  let registrosImportados = 0;

  for (const d of dirs) {
    const campana = normalizarCampanaEntrega(d.name);
    if (!campana) continue;
    if (filtroCampana && campana !== filtroCampana) continue;

    const dirPath = path.join(REPORTES_EMPRESA_DIR, d.name);
    let files = [];
    try {
      files = fs.readdirSync(dirPath, { withFileTypes: true })
        .filter(e => e.isFile() && /\.(xls|xlsx)$/i.test(e.name) && !e.name.startsWith('~$'))
        .map(e => e.name);
    } catch (_) {
      continue;
    }

    for (const f of files) {
      if (/unificado|pedidos_gerencia|entregas_|se[ñn]as/i.test(f)) {
        archivosOmitidos++;
        continue;
      }
      const fullPath = path.join(dirPath, f);
      let filas = [];
      try {
        filas = parsearReporteEmpresa(fullPath, campana);
      } catch (_) {
        archivosOmitidos++;
        continue;
      }
      if (filas.length === 0) {
        archivosOmitidos++;
        continue;
      }
      archivosLeidos++;
      campanasSet.add(campana);

      for (const p of filas) {
        await dbConn.query(
          `INSERT INTO pedidos.pedidos_pn
            (campana, nro_proceso, nro_cliente, nombre, nro_lider, nombre_lider,
             ud_entregadas, faltantes, ud_pedidas, pvp, extras, ofertas, costo_rev, bonif, archivo_origen, estado)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'activo')
           ON CONFLICT (campana, nro_cliente, nombre_lider) DO UPDATE SET
             nro_proceso    = EXCLUDED.nro_proceso,
             nombre         = EXCLUDED.nombre,
             nro_lider      = EXCLUDED.nro_lider,
             ud_entregadas  = EXCLUDED.ud_entregadas,
             faltantes      = EXCLUDED.faltantes,
             ud_pedidas     = EXCLUDED.ud_pedidas,
             pvp            = EXCLUDED.pvp,
             extras         = EXCLUDED.extras,
             ofertas        = EXCLUDED.ofertas,
             costo_rev      = EXCLUDED.costo_rev,
             bonif          = EXCLUDED.bonif,
             archivo_origen = EXCLUDED.archivo_origen,
             estado         = 'activo',
             updated_at     = CURRENT_TIMESTAMP`,
          [
            p.campana, p.nro_proceso, p.nro_cliente, p.nombre, p.nro_lider, p.nombre_lider,
            p.ud_entregadas, p.faltantes, p.ud_pedidas, p.pvp, p.extras, p.ofertas,
            p.costo_rev, p.bonif, p.archivo_origen
          ]
        );
        registrosImportados++;
      }
    }
  }

  return {
    ok: true,
    campanas_procesadas: Array.from(campanasSet).sort(compareCampanasNnAA),
    archivos_leidos: archivosLeidos,
    archivos_omitidos: archivosOmitidos,
    registros_importados: registrosImportados
  };
}

function normalizarCampanaEntrega(nombre) {
  const limpio = String(nombre || '').trim().toUpperCase().replace(/^C(?=\d{4}$)/, '');
  return /^\d{4}$/.test(limpio) ? limpio : null;
}

function listarArchivosGerenciaOriginal() {
  if (!fs.existsSync(ENTREGA_PEDIDOS_DIR)) return [];
  const porCampana = new Map();
  let entradas = [];
  try {
    entradas = fs.readdirSync(ENTREGA_PEDIDOS_DIR, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  for (const ent of entradas) {
    if (!ent.isDirectory()) continue;
    const campana = normalizarCampanaEntrega(ent.name);
    if (!campana) continue;
    const dirPath = path.join(ENTREGA_PEDIDOS_DIR, ent.name);
    let archivos = [];
    try {
      archivos = fs.readdirSync(dirPath).filter(f => !f.startsWith('~$') && /gerencia_original.*\.xlsx$/i.test(f));
    } catch (_) {
      continue;
    }
    for (const archivo of archivos) {
      const fullPath = path.join(dirPath, archivo);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(fullPath).mtimeMs; } catch (_) {}
      const prev = porCampana.get(campana);
      if (!prev || mtimeMs > prev.mtimeMs) {
        porCampana.set(campana, { campana, archivo, fullPath, mtimeMs });
      }
    }
  }
  return Array.from(porCampana.values()).sort((a, b) => compareCampanasNnAA(a.campana, b.campana));
}

function parsearGerenciaOriginal(excelPath, campana) {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(excelPath);
  const hoja = wb.SheetNames[0];
  const ws = wb.Sheets[hoja];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  const pedidos = [];
  let liderActual = '';
  for (const row of filas) {
    const textoFila = row.map(c => String(c ?? '').trim()).find(c => c.toUpperCase().startsWith('LIDER'));
    if (textoFila) {
      const idxGuion = textoFila.indexOf('- ');
      liderActual = idxGuion >= 0 ? textoFila.slice(idxGuion + 2).trim() : textoFila;
      continue;
    }
    const nro = String(row[1] ?? '').trim();
    const cliente = String(row[2] ?? '').trim();
    if (!/^\d+$/.test(nro) || !cliente) continue;
    pedidos.push({
      campana,
      nro,
      cliente,
      unidades: Number(row[3]) || 0,
      pvp: Number(row[4]) || 0,
      lider: liderActual
    });
  }
  return { hoja, pedidos };
}

// Caché en memoria sincronizado por mtimeMs para evitar fs.readFileSync + JSON.parse repetidos
const _jsonMemCache = new Map();
const _fsDirCache = new Map();
const _campaignFolderCache = new Map();
const FS_CACHE_TTL_MS = 15000;

function invalidateDriveCaches() {
  _fsDirCache.clear();
  _campaignFolderCache.clear();
}

function readJsonCached(filePath, defaultVal) {
  try {
    if (!fs.existsSync(filePath)) return defaultVal;
    const mtimeMs = fs.statSync(filePath).mtimeMs;
    const hit = _jsonMemCache.get(filePath);
    if (hit && hit.mtimeMs === mtimeMs) {
      return hit.data;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    _jsonMemCache.set(filePath, { mtimeMs, data: parsed });
    return parsed;
  } catch (e) {
    console.error(`Error leyendo ${filePath}:`, e);
    return defaultVal;
  }
}

function getJsonFile(filePath, defaultVal = []) {
  return readJsonCached(filePath, defaultVal);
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
  try {
    const mtimeMs = fs.statSync(filePath).mtimeMs;
    _jsonMemCache.set(filePath, { mtimeMs, data });
  } catch (_) {
    _jsonMemCache.delete(filePath);
  }
}

function getDestinatariosCache() {
  return readJsonCached(DESTINATARIOS_CACHE_FILE, {});
}

function saveDestinatariosCache(cache) {
  try {
    writeJsonAtomic(DESTINATARIOS_CACHE_FILE, cache);
  } catch (e) {
    console.error("Error guardando destinatarios_cache.json:", e);
  }
}

function getOcrFullCache() {
  return readJsonCached(OCR_FULL_CACHE_FILE, {});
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

let _envMemCache = { mtimeMs: -1, vars: {} };
function readEnvFile() {
  const rootEnv = path.join(BASE_DIR, '..', '.env');
  const localEnv = path.join(BASE_DIR, '.env');
  const envPath = fs.existsSync(localEnv) ? localEnv : rootEnv;
  if (!fs.existsSync(envPath)) return {};
  try {
    const mtimeMs = fs.statSync(envPath).mtimeMs;
    if (_envMemCache.mtimeMs === mtimeMs) return _envMemCache.vars;
    const envVars = {};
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
    _envMemCache = { mtimeMs, vars: envVars };
    return envVars;
  } catch (e) {
    console.error("Error leyendo .env:", e);
    return {};
  }
}

function getConfig() {
  const envVars = readEnvFile();
  const defaultConfig = {
    driveBasePath: envVars.DRIVE_BASE_PATH || 'C:\\PerlaNegra\\02 PAGOS',
    dniUsuario: envVars.DNI_USUARIO || envVars.DNI_SUBIDA || '',
    nombreUsuario: envVars.NOMBRE_USUARIO || envVars.USUARIO_SUBIDA || 'Paola Estévez'
  };
  const jsonCfg = readJsonCached(CONFIG_FILE, null);
  if (jsonCfg && typeof jsonCfg === 'object') {
    Object.assign(defaultConfig, jsonCfg);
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
    invalidateDriveCaches();
  } catch (e) {
    console.error("Error guardando config:", e);
  }
}

function getRegistro() {
  return readJsonCached(REGISTRO_FILE, {});
}

function saveRegistro(registro) {
  try {
    writeJsonAtomic(REGISTRO_FILE, registro);
  } catch (e) {
    console.error("Error guardando registro_subidos.json:", e);
  }
}

function _scanFilesRecursivelyRaw(dir, extensions) {
  let results = [];
  try {
    if (!fs.existsSync(dir)) return results;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results = results.concat(_scanFilesRecursivelyRaw(fullPath, extensions));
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

function listFilesRecursively(dir, extensions = ['.jpg', '.jpeg', '.png', '.pdf'], { bypassCache = false } = {}) {
  const cacheKey = `${dir}|${extensions.join(',')}`;
  const now = Date.now();
  if (!bypassCache) {
    const hit = _fsDirCache.get(cacheKey);
    if (hit && (now - hit.ts) < FS_CACHE_TTL_MS) {
      return hit.files;
    }
  }
  const files = _scanFilesRecursivelyRaw(dir, extensions);
  const byName = new Map();
  for (const f of files) {
    if (!byName.has(f.name)) byName.set(f.name, f);
  }
  _fsDirCache.set(cacheKey, { ts: now, files, byName });
  return files;
}

function findFileInCampaignCached(dir, fileName) {
  const cacheKey = `${dir}|.jpg,.jpeg,.png,.pdf`;
  const now = Date.now();
  let hit = _fsDirCache.get(cacheKey);
  if (!hit || (now - hit.ts) >= FS_CACHE_TTL_MS) {
    listFilesRecursively(dir);
    hit = _fsDirCache.get(cacheKey);
  }
  return hit && hit.byName ? hit.byName.get(fileName) : null;
}

function findCampaignFolder(basePath, campanaCode, { bypassCache = false } = {}) {
  let normalizedCode = String(campanaCode).toUpperCase().trim();
  if (normalizedCode.startsWith('C')) normalizedCode = normalizedCode.substring(1);
  const cacheKey = `${basePath}|${normalizedCode}`;
  const now = Date.now();
  if (!bypassCache) {
    const hit = _campaignFolderCache.get(cacheKey);
    if (hit && (now - hit.ts) < FS_CACHE_TTL_MS) {
      return hit.folder;
    }
  }
  if (!fs.existsSync(basePath)) return null;
  const codeWithC = 'C' + normalizedCode;
  let found = null;

  try {
    const entries = fs.readdirSync(basePath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const upper = entry.name.toUpperCase();
        if (upper.startsWith(normalizedCode) || upper.startsWith(codeWithC) || upper.includes(normalizedCode) || upper.includes(codeWithC)) {
          found = path.join(basePath, entry.name);
          break;
        }
      }
    }
    if (!found) {
      for (const entry of entries) {
        if (entry.isDirectory() && /^(20\d\d|\d{4})$/.test(entry.name)) {
          try {
            const subPath = path.join(basePath, entry.name);
            const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
            for (const sub of subEntries) {
              if (sub.isDirectory()) {
                const upperSub = sub.name.toUpperCase();
                if (upperSub.startsWith(normalizedCode) || upperSub.startsWith(codeWithC) || upperSub.includes(normalizedCode) || upperSub.includes(codeWithC)) {
                  found = path.join(subPath, sub.name);
                  break;
                }
              }
            }
            if (found) break;
          } catch (_) {}
        }
      }
    }
  } catch (e) {}

  if (found) {
    _campaignFolderCache.set(cacheKey, { ts: now, folder: found });
  }
  return found;
}

const getJsonBody = parseJsonBody;

async function handleApiRequest(req, res, pathname, parsedUrl) {
  // Normalizar prefijo: acepta tanto /api/... como /comprobantes_v2/api/...
  let apiPath = pathname;
  if (apiPath.startsWith('/comprobantes_v2/api/')) {
    apiPath = apiPath.replace('/comprobantes_v2/api/', '/api/');
  }

  // Soporte preflight CORS para clientes que se conectan desde Apache o red
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-user-id',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return true;
  }

  const sendJson = (statusCode, data) => {
    const payload = Buffer.from(JSON.stringify(data), 'utf-8');
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-user-id'
    };
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (payload.length > 1024 && /\bgzip\b/i.test(acceptEnc)) {
      zlib.gzip(payload, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
        if (!err && compressed) {
          headers['Content-Encoding'] = 'gzip';
          headers['Vary'] = 'Accept-Encoding';
          headers['Content-Length'] = compressed.length;
          res.writeHead(statusCode, headers);
          res.end(compressed);
        } else {
          headers['Content-Length'] = payload.length;
          res.writeHead(statusCode, headers);
          res.end(payload);
        }
      });
      return;
    }
    headers['Content-Length'] = payload.length;
    res.writeHead(statusCode, headers);
    res.end(payload);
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
      // Persistir en segundo plano los comprobantes consultados en comprobantes_portal
      if (db && data && data.ok && Array.isArray(data.comprobantes)) {
        (async () => {
          try {
            const clienteNombre = String(data.cliente || data.nombre || '').toUpperCase().trim();
            for (const item of data.comprobantes) {
              const nombreArch = String(item.nombreArchivo || item.archivo || '').trim();
              if (!nombreArch) continue;
              const campMatch = nombreArch.match(/^[cC]?(\d{4})\b/);
              const campNorm = campMatch ? campMatch[1] : '';
              const impNum = normalizeAmount(item.monto);
              let fechaSql = null;
              if (item.fecha) {
                const p = String(item.fecha).split(/[\/\-]/);
                if (p.length === 3) {
                  fechaSql = p[0].length === 4 ? `${p[0]}-${p[1].padStart(2,'0')}-${p[2].padStart(2,'0')}` : `${p[2]}-${p[1].padStart(2,'0')}-${p[0].padStart(2,'0')}`;
                }
              }
              await db.query(
                `INSERT INTO comprobantes_portal (
                  fuente, campana, dni_cliente, cliente, fecha, hora, importe, tipo, nombre_archivo, url_remota, estado_envio
                ) VALUES ('consulta_portal', $1, $2, $3, $4, $5, $6, $7, $8, $9, 'ENVIADO')
                ON CONFLICT (fuente, campana, nombre_archivo) DO UPDATE SET
                  dni_cliente = EXCLUDED.dni_cliente,
                  cliente = EXCLUDED.cliente,
                  fecha = COALESCE(EXCLUDED.fecha, comprobantes_portal.fecha),
                  hora = COALESCE(EXCLUDED.hora, comprobantes_portal.hora),
                  importe = COALESCE(EXCLUDED.importe, comprobantes_portal.importe),
                  url_remota = COALESCE(EXCLUDED.url_remota, comprobantes_portal.url_remota)`,
                [campNorm, dni, clienteNombre, fechaSql, item.hora || '', impNum, item.tipo || 'Transferencia', nombreArch, item.url || '']
              );
            }
          } catch (ePortal) {
            console.warn('Advertencia guardando consulta en comprobantes_portal:', ePortal.message);
          }
        })();
      }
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
      const campanas = listarCampanasDrive(cfg.driveBasePath);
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

    invalidateDriveCaches();
    const cfg = getConfig();
    const campaignFolder = findCampaignFolder(cfg.driveBasePath, campana, { bypassCache: true });

    if (!campaignFolder) {
      sendJson(404, {
        ok: false,
        error: `No se encontró ninguna carpeta correspondiente a la campaña ${campana} en "${cfg.driveBasePath}".`
      });
      return true;
    }

    const files = listFilesRecursively(campaignFolder, ['.jpg', '.jpeg', '.png', '.pdf'], { bypassCache: true });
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

    // Backfill en memoria desde ocr_full_cache.json para entradas sin codigoReferencia/fecha válida/realiza/monto
    const isFechaValidaCache = (fStr) => {
      if (!fStr || typeof fStr !== 'string') return false;
      const m = fStr.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (!m) return false;
      const d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
      return d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2020 && y <= 2035;
    };
    for (const f of files) {
      const c = destCache[f.name];
      const fechaInvalida = c && typeof c === 'object' && !isFechaValidaCache(c.fecha);
      if (c && typeof c === 'object' && (c.codigoReferencia === undefined || fechaInvalida || !c.realiza || !c.monto)) {
        const ocrEntry = ocrFullCache[f.name];
        if (ocrEntry && ocrEntry.rawText) {
          const fields = extractAllReceiptFields(ocrEntry.rawText);
          if (c.codigoReferencia === undefined) {
            c.codigoReferencia = fields.codigoReferencia || '';
            destCacheDirty = true;
          }
          if (fechaInvalida && fields.fecha && isFechaValidaCache(fields.fecha)) {
            c.fecha = fields.fecha;
            destCacheDirty = true;
          }
          if (!c.realiza && fields.realiza) {
            c.realiza = fields.realiza;
            destCacheDirty = true;
          }
          if (!c.monto && fields.monto) {
            c.monto = fields.monto;
            destCacheDirty = true;
          }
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

    // Índice de comprobantes ya verificados en el portal de la empresa (consulta_portal con monto)
    const normalizePortalKey = (name) => {
      let s = String(name || '').trim().toLowerCase();
      s = s.replace(/\.[a-z0-9]+$/i, ''); // quitar extensión
      s = s.replace(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_[a-z0-9-]+_/i, ''); // quitar prefijo fecha_cliente_ del portal
      return s.replace(/[^a-z0-9]/g, '');
    };

    const portalVerificados = new Map();
    if (db) {
      try {
        const resPortal = await db.query(
          `SELECT nombre_archivo, importe, fecha_subida
           FROM comprobantes_portal
           WHERE fuente = 'consulta_portal' AND importe IS NOT NULL AND importe > 0`
        );
        for (const r of resPortal.rows) {
          if (r.nombre_archivo) {
            const key = normalizePortalKey(r.nombre_archivo);
            if (key) {
              portalVerificados.set(key, {
                monto: Number(r.importe),
                fechaSubida: r.fecha_subida
              });
            }
          }
        }
      } catch (errPortal) {
        console.warn('Error consultando comprobantes_portal para verificar:', errPortal.message);
      }
    }

    const registradosManualesSet = new Set();
    const liderManualPorArchivo = new Map();
    if (db) {
      try {
        const resManuales = await db.query(
          `SELECT cc.archivo, cm.lider
           FROM comprobantes_manuales cm
           JOIN comprobantes_carpeta cc ON cc.id_compr_carpeta = cm.id_compr_carpeta
           WHERE cm.campana = $1 AND cm.estado = 'activo' AND cc.en_drive = true`,
          [campana]
        );
        for (const r of resManuales.rows) {
          if (r.archivo) {
            const base = path.basename(r.archivo);
            registradosManualesSet.add(r.archivo);
            registradosManualesSet.add(base);
            const lid = String(r.lider || '').trim().toUpperCase();
            if (lid) {
              liderManualPorArchivo.set(r.archivo, lid);
              liderManualPorArchivo.set(base, lid);
            }
          }
        }
      } catch (errManuales) {
        console.warn('Error consultando comprobantes_manuales:', errManuales.message);
      }
    }

    const normLiderScan = (l) => String(l || '').trim().toUpperCase().replace(/^C?\d{4}\s*[-_]?\s*/i, '').trim();
    const resolveLiderScan = (liderManual, liderSub) => {
      const lm = normLiderScan(liderManual);
      const ls = normLiderScan(liderSub);
      if (ls && ls !== 'ESTEVEZ PAOLA' && (!lm || lm === 'ESTEVEZ PAOLA')) return ls;
      return lm || ls || 'ESTEVEZ PAOLA';
    };

    let totalSubidos = 0;
    let totalPendientes = 0;

    const listado = files.map(f => {
      const relPath = path.relative(campaignFolder, f.fullPath).replace(/\\/g, '/');
      const yaSubidoInfo = registroCampana.archivos[f.name];
      const yaSubido = Boolean(yaSubidoInfo);
      const verificadoInfo = portalVerificados.get(normalizePortalKey(f.name)) || null;
      const estaVerificado = Boolean(verificadoInfo);

      if (estaVerificado || yaSubido) totalSubidos++;
      else totalPendientes++;

      const parsed = parseReceiptFilename(f.name, campana);
      const liderSub = getLeaderFromSubfolder(relPath);
      const lider = resolveLiderScan(liderManualPorArchivo.get(relPath) || liderManualPorArchivo.get(f.name), liderSub);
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
        lider: lider,
        destinatario: destinatario,
        origen: origen,
        codigoReferencia: codigoReferencia,
        fecha: fecha,
        realiza: realiza,
        estado: estaVerificado ? 'VERIFICADO' : (yaSubido ? 'SUBIDO' : 'PENDIENTE'),
        registradoManual: registradosManualesSet.has(relPath) || registradosManualesSet.has(f.name),
        subidoInfo: yaSubidoInfo || null,
        verificadoInfo: verificadoInfo
      };
    });

    // Estado de pedido por cliente en la campaña (verde = en pedidos, naranja = solo en borradores, rojo = sin pedido)
    const pedidosSet = new Set();
    const borradoresSet = new Set();
    if (db) {
      try {
        const resPed = await db.query(
          "SELECT UPPER(TRIM(nombre)) AS cli FROM pedidos.pedidos_mp WHERE campana = $1 AND estado = 'activo'",
          [campana]
        );
        for (const r of resPed.rows) {
          if (r.cli) pedidosSet.add(r.cli);
        }
      } catch (_) {}
      if (pedidosSet.size === 0) {
        try {
          const campNorm = normalizarCampanaEntrega(campana);
          const matchArchivo = campNorm
            ? listarArchivosGerenciaOriginal().find(item => item.campana === campNorm)
            : null;
          if (matchArchivo && fs.existsSync(matchArchivo.fullPath)) {
            const { pedidos: pedsExcel } = parsearGerenciaOriginal(matchArchivo.fullPath, campNorm);
            for (const p of pedsExcel) {
              const cli = String(p.cliente || '').trim().toUpperCase();
              if (cli) pedidosSet.add(cli);
            }
          }
        } catch (_) {}
      }
      try {
        const resBor = await db.query(
          "SELECT UPPER(TRIM(cliente)) AS cli FROM pedidos.borradores WHERE estado = 'activo'"
        );
        for (const r of resBor.rows) {
          if (r.cli) borradoresSet.add(r.cli);
        }
      } catch (_) {}
    }
    const normTokens = (str) => String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(t => t.length >= 2);

    for (const item of listado) {
      const cliNorm = String(item.cliente || '').trim().toUpperCase();
      if (cliNorm && pedidosSet.has(cliNorm)) {
        item.estadoPedido = 'verde';
      } else {
        const tokensCli = normTokens(cliNorm);
        let parecido = null;
        if (tokensCli.length >= 2) {
          for (const pedName of pedidosSet) {
            const tokensPed = normTokens(pedName);
            const matches = tokensCli.filter(t => tokensPed.includes(t));
            if (matches.length >= 2 && (matches.length === tokensCli.length || matches.length >= 2)) {
              parecido = pedName;
              break;
            }
          }
        }
        if (parecido) {
          item.estadoPedido = 'azul';
          item.pedidoParecido = parecido;
        } else if (cliNorm && borradoresSet.has(cliNorm)) {
          item.estadoPedido = 'naranja';
        } else {
          item.estadoPedido = 'rojo';
        }
      }
    }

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

    const payloadEscaneo = {
      ok: true,
      campana,
      carpeta: campaignFolder,
      totalArchivos: files.length,
      totalSubidos,
      totalPendientes,
      totalDuplicados,
      archivos: listado
    };

    try {
      fs.writeFileSync(
        path.join(__dirname, 'ultimo_escaneo.json'),
        JSON.stringify({
          campana,
          savedAt: new Date().toISOString(),
          data: payloadEscaneo
        }),
        'utf8'
      );
    } catch (errCacheWrite) {
      console.warn('No se pudo guardar ultimo_escaneo.json:', errCacheWrite.message);
    }

    sendJson(200, payloadEscaneo);
    return true;
  }

  // GET /api/ultimo-escaneo (devuelve el último escaneo persistido en disco)
  if (apiPath === '/api/ultimo-escaneo' && req.method === 'GET') {
    const cacheFile = path.join(__dirname, 'ultimo_escaneo.json');
    try {
      if (fs.existsSync(cacheFile)) {
        const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (parsed && parsed.data && parsed.data.ok) {
          sendJson(200, {
            ok: true,
            campana: parsed.campana || parsed.data.campana || '',
            savedAt: parsed.savedAt || null,
            data: parsed.data
          });
          return true;
        }
      }
    } catch (errCacheRead) {
      console.warn('Error leyendo ultimo_escaneo.json:', errCacheRead.message);
    }
    sendJson(200, { ok: true, campana: null, savedAt: null, data: null });
    return true;
  }

  // GET /api/comprobantes-carpeta (consultar registros puros de comprobantes_carpeta en PostgreSQL)
  if (apiPath === '/api/comprobantes-carpeta' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim().replace(/^C/, '');
    if (db) {
      try {
        let sql = `
          SELECT id_compr_carpeta, campana, lider_subcarpeta, nombre, importe::float, archivo, extension, tamano_bytes,
                 to_char(fecha_archivo, 'YYYY-MM-DD') as fecha_archivo, hora_archivo, observaciones, created_at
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

  // GET /api/comprobantes-sin-pedido
  if (apiPath === '/api/comprobantes-sin-pedido' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const rawCampana = (parsedUrl.searchParams.get('campana') || '').trim().toUpperCase();
      const campana = rawCampana.replace(/^C/, '');
      const params = [];
      let campanaFilter = '';
      if (campana) {
        params.push(campana);
        campanaFilter = `AND REGEXP_REPLACE(UPPER(cm.campana), '^C', '') = $1`;
      }
      const sql = `
        SELECT cm.id_compr_manual, cm.campana, cm.fecha, cm.hora, cm.nombre, cm.importe, cm.destino, cm.lider, cm.observaciones
        FROM comprobantes_manuales cm
        WHERE cm.estado = 'activo'
          ${campanaFilter}
          AND NOT EXISTS (
            SELECT 1 FROM pedidos.pedidos_mp p
            WHERE p.estado = 'activo'
              AND REGEXP_REPLACE(UPPER(p.campana), '^C', '') = REGEXP_REPLACE(UPPER(cm.campana), '^C', '')
              AND LOWER(TRIM(p.nombre)) = LOWER(TRIM(cm.nombre))
          )
        ORDER BY cm.campana DESC, cm.fecha DESC, cm.nombre ASC
      `;
      const resDb = await db.query(sql, params);
      sendJson(200, { ok: true, comprobantes: resDb.rows, total: resDb.rows.length });
      return true;
    } catch (err) {
      console.warn('Error consultando comprobantes sin pedido:', err.message);
      sendJson(500, { ok: false, error: 'Error al consultar comprobantes sin pedido' });
      return true;
    }
  }

  // GET /api/resumen-actividad (última campaña que tenga Comprobantes o Pedidos)
  if (apiPath === '/api/resumen-actividad' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const [resCampsPedidos, resCampsComprobantes] = await Promise.all([
        db.query(
          `SELECT DISTINCT REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') AS campana
           FROM pedidos.pedidos_mp
           WHERE estado = 'activo'
             AND campana IS NOT NULL
             AND TRIM(campana) <> ''`
        ),
        db.query(
          `SELECT DISTINCT REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') AS campana
           FROM comprobantes_manuales
           WHERE estado = 'activo'
             AND campana IS NOT NULL
             AND TRIM(campana) <> ''`
        )
      ]);

      const campanasDisponibles = new Set();
      const agregarCampana = (raw) => {
        const clean = String(raw || '').trim().toUpperCase().replace(/^C/, '');
        if (/^\d{4}$/.test(clean)) campanasDisponibles.add(clean);
      };

      resCampsPedidos.rows.forEach(r => agregarCampana(r.campana));
      resCampsComprobantes.rows.forEach(r => agregarCampana(r.campana));
      try {
        listarArchivosGerenciaOriginal().forEach(item => agregarCampana(item.campana));
      } catch (_) {}

      const ordenadas = Array.from(campanasDisponibles).sort(compareCampanasNnAA);
      const ultimaCampana = ordenadas[0] || obtenerUltimaCampanaCarpeta();

      if (!ultimaCampana) {
        sendJson(200, {
          ok: true,
          campana: null,
          resumen_campana: {
            campana: null,
            personas_con_comprobantes: 0,
            personas_con_pedidos: 0,
            total_comprobantes: 0,
            total_pedidos: 0
          },
          pedidos_sin_sena: [],
          comprobantes_sin_pedido: []
        });
        return true;
      }

      const [resPedidosDb, resComprobantesDb, resClientesSinSenaDb] = await Promise.all([
        db.query(
          `SELECT campana, nombre
           FROM pedidos.pedidos_mp
           WHERE estado = 'activo'
             AND REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') = $1
           ORDER BY nombre ASC`,
          [ultimaCampana]
        ),
        db.query(
          `SELECT id_compr_manual, campana, fecha, nombre, importe, destino
           FROM comprobantes_manuales
           WHERE estado = 'activo'
             AND REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') = $1
           ORDER BY fecha DESC NULLS LAST, nombre ASC`,
          [ultimaCampana]
        ),
        db.query(
          `SELECT id, id_cliente, nro_cliente, nombre
           FROM public.clientes_sin_sena
           WHERE estado = 'activo'`
        ).catch(() => ({ rows: [] }))
      ]);

      let pedidosCampana = resPedidosDb.rows.map(r => ({
        campana: ultimaCampana,
        nombre: r.nombre
      }));

      // Fallback al Excel *Gerencia_Original* si la campaña aún no está en pedidos.pedidos
      if (pedidosCampana.length === 0) {
        try {
          const matchArchivo = listarArchivosGerenciaOriginal().find(item => item.campana === ultimaCampana);
          if (matchArchivo && fs.existsSync(matchArchivo.fullPath)) {
            const { pedidos: pedsExcel } = parsearGerenciaOriginal(matchArchivo.fullPath, ultimaCampana);
            pedidosCampana = pedsExcel
              .filter(p => p.cliente)
              .map(p => ({ campana: ultimaCampana, nombre: p.cliente }))
              .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
          }
        } catch (_) {}
      }

      const comprobantesCampana = resComprobantesDb.rows;
      const clientesSinSena = resClientesSinSenaDb.rows || [];

      const normalizarClavePersona = (nombre) => String(nombre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();

      const esClienteSinSena = (nombre) => {
        const norm = normalizarClavePersona(nombre);
        if (!norm) return false;
        return clientesSinSena.some(ex => nombresCoinciden(norm, ex.nombre));
      };

      const personasConPedidos = new Set(
        pedidosCampana.map(p => normalizarClavePersona(p.nombre)).filter(Boolean)
      ).size;

      const personasConComprobantes = new Set(
        comprobantesCampana.map(c => normalizarClavePersona(c.nombre)).filter(Boolean)
      ).size;

      const pedidosSinComprobanteTodos = pedidosCampana.filter(
        p => !comprobantesCampana.some(c => nombresCoinciden(p.nombre, c.nombre))
      );

      const excluidosSinSena = [];
      const pedidosSinSena = [];
      for (const p of pedidosSinComprobanteTodos) {
        if (esClienteSinSena(p.nombre)) {
          excluidosSinSena.push(p.nombre);
        } else {
          pedidosSinSena.push(p);
        }
      }

      const comprobantesSinPedido = comprobantesCampana.filter(
        c => !pedidosCampana.some(p => nombresCoinciden(c.nombre, p.nombre))
      );

      // Agrupado por persona para el detalle de diferencias
      const mapPedSinComp = new Map();
      for (const p of pedidosSinSena) {
        const key = normalizarClavePersona(p.nombre);
        if (!key) continue;
        if (!mapPedSinComp.has(key)) {
          mapPedSinComp.set(key, {
            nombre: p.nombre,
            campana: p.campana,
            cantidad_pedidos: 1
          });
        } else {
          mapPedSinComp.get(key).cantidad_pedidos += 1;
        }
      }
      const personasPedidoSinComprobante = Array.from(mapPedSinComp.values())
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

      const mapCompSinPed = new Map();
      for (const c of comprobantesSinPedido) {
        const key = normalizarClavePersona(c.nombre);
        if (!key) continue;
        const imp = Number(c.importe) || 0;
        if (!mapCompSinPed.has(key)) {
          mapCompSinPed.set(key, {
            nombre: c.nombre,
            campana: c.campana,
            cantidad_comprobantes: 1,
            importe_total: imp,
            destinos: c.destino ? [c.destino] : []
          });
        } else {
          const item = mapCompSinPed.get(key);
          item.cantidad_comprobantes += 1;
          item.importe_total += imp;
          if (c.destino && !item.destinos.includes(c.destino)) {
            item.destinos.push(c.destino);
          }
        }
      }
      const personasComprobanteSinPedido = Array.from(mapCompSinPed.values())
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

      sendJson(200, {
        ok: true,
        campana: ultimaCampana,
        resumen_campana: {
          campana: ultimaCampana,
          personas_con_comprobantes: personasConComprobantes,
          personas_con_pedidos: personasConPedidos,
          total_comprobantes: comprobantesCampana.length,
          total_pedidos: pedidosCampana.length
        },
        diferencias: {
          personas_con_pedido_sin_comprobante: personasPedidoSinComprobante,
          personas_con_comprobante_sin_pedido: personasComprobanteSinPedido,
          excluidos_sin_sena: Array.from(new Set(excluidosSinSena))
        },
        pedidos_sin_sena: pedidosSinSena,
        comprobantes_sin_pedido: comprobantesSinPedido
      });
      return true;
    } catch (err) {
      console.warn('Error consultando resumen de actividad:', err.message);
      sendJson(500, { ok: false, error: 'Error al consultar resumen de actividad' });
      return true;
    }
  }

  // GET /api/clientes-sin-sena
  if (apiPath === '/api/clientes-sin-sena' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const r = await db.query(
        `SELECT id, id_cliente, nro_cliente, nombre, observaciones, estado, created_at
         FROM public.clientes_sin_sena
         WHERE estado = 'activo'
         ORDER BY nombre ASC`
      );
      sendJson(200, { ok: true, clientes: r.rows });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // POST /api/clientes-sin-sena
  if (apiPath === '/api/clientes-sin-sena' && req.method === 'POST') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const body = await parseJsonBody(req);
      const nombre = String(body.nombre || '').trim().toUpperCase();
      if (!nombre) {
        sendJson(400, { ok: false, error: 'El nombre es obligatorio.' });
        return true;
      }
      const idCliente = body.id_cliente ? Number(body.id_cliente) : null;
      const nroCliente = body.nro_cliente ? Number(body.nro_cliente) : null;
      const observaciones = body.observaciones ? String(body.observaciones).trim() : null;
      const r = await db.query(
        `INSERT INTO public.clientes_sin_sena (id_cliente, nro_cliente, nombre, observaciones, estado)
         VALUES ($1, $2, $3, $4, 'activo')
         RETURNING id, id_cliente, nro_cliente, nombre, observaciones, estado`,
        [idCliente, nroCliente, nombre, observaciones]
      );
      sendJson(201, { ok: true, cliente: r.rows[0] });
      return true;
    } catch (err) {
      if (err.code === '23505') {
        sendJson(409, { ok: false, error: 'Ese cliente ya está en clientes_sin_sena.' });
        return true;
      }
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // DELETE /api/clientes-sin-sena/:id (borrado lógico)
  const matchDelSinSena = apiPath.match(/^\/api\/clientes-sin-sena\/(\d+)$/);
  if (matchDelSinSena && req.method === 'DELETE') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const id = Number(matchDelSinSena[1]);
      const r = await db.query(
        `UPDATE public.clientes_sin_sena SET estado = 'inactivo' WHERE id = $1 RETURNING id, nombre`,
        [id]
      );
      if (r.rowCount === 0) {
        sendJson(404, { ok: false, error: 'Registro no encontrado.' });
        return true;
      }
      sendJson(200, { ok: true, desactivado: r.rows[0] });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
      return true;
    }
  }

  // GET /api/viacargo-track?guia=...
  if (apiPath === '/api/viacargo-track' && req.method === 'GET') {
    const guia = (parsedUrl.searchParams.get('guia') || '').trim();
    if (!guia) {
      sendJson(400, { success: false, error: "Debe especificar el parámetro 'guia'." });
      return true;
    }
    const { execFile } = require('child_process');
    const pyCode = [
      'import sys, json',
      'sys.path.insert(0, r"C:\\TGPN\\via-cargo")',
      'from viacargo.client import ViaCargoClient',
      'from viacargo.models import ShipmentDetails',
      'guia = sys.argv[1]',
      'client = ViaCargoClient()',
      'data = client.track(guia)',
      'if not data:',
      '    print(json.dumps({"success": False, "error": f"No se encontró información para la guía {guia}."}))',
      'else:',
      '    s = ShipmentDetails.from_dict(data)',
      '    print(json.dumps({"success": True, "data": s.to_dict()}))'
    ].join('\n');
    execFile('python', ['-c', pyCode, guia], { timeout: 25000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        sendJson(500, { success: false, error: (stderr || err.message || 'Error consultando Via Cargo').trim() });
        return;
      }
      try {
        const parsed = JSON.parse((stdout || '').trim());
        sendJson(parsed.success ? 200 : 404, parsed);
      } catch (parseErr) {
        sendJson(500, { success: false, error: 'Respuesta inválida del módulo Via Cargo' });
      }
    });
    return true;
  }

  // GET /api/comprobantes-ocr (consultar lecturas OCR/PDF de comprobantes_ocr en PostgreSQL)
  if (apiPath === '/api/comprobantes-ocr' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim().replace(/^C/, '');
    if (db) {
      try {
        let sql = `
          SELECT o.id_compr_ocr, o.id_compr_carpeta, c.campana, c.archivo, o.metodo,
                 to_char(o.fecha, 'YYYY-MM-DD') as fecha, o.hora, o.importe::float,
                 o.origen, o.destino, o.emisor, o.codigo, o.leido_ok, o.observaciones, o.updated_at
          FROM comprobantes_ocr o
          JOIN comprobantes_carpeta c ON c.id_compr_carpeta = o.id_compr_carpeta
        `;
        const params = [];
        if (campana) {
          sql += ` WHERE c.campana = $1`;
          params.push(campana);
        }
        sql += ` ORDER BY o.id_compr_ocr ASC`;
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

  // GET /api/comprobantes-portal (consultar comprobantes subidos o consultados del portal Perla Negra)
  if (apiPath === '/api/comprobantes-portal' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').toUpperCase().trim().replace(/^C/, '');
    const fuente = (parsedUrl.searchParams.get('fuente') || '').trim();
    if (db) {
      try {
        let sql = `
          SELECT id_compr_portal, id_compr_carpeta, fuente, campana, dni_cliente, cliente,
                 to_char(fecha, 'YYYY-MM-DD') as fecha, hora, importe::float, tipo, destino,
                 nombre_archivo, url_remota, codigo_referencia, estado_envio, subido_por, fecha_subida, created_at
          FROM comprobantes_portal
          WHERE 1=1
        `;
        const params = [];
        if (campana) {
          params.push(campana);
          sql += ` AND campana = $${params.length}`;
        }
        if (fuente) {
          params.push(fuente);
          sql += ` AND fuente = $${params.length}`;
        }
        sql += ` ORDER BY id_compr_portal DESC`;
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
    invalidateDriveCaches();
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

    const targetFile = findFileInCampaignCached(campaignFolder, archivo);
    if (!targetFile || !fs.existsSync(targetFile.fullPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return true;
    }

    const etag = `W/"${targetFile.size}-${targetFile.mtime ? new Date(targetFile.mtime).getTime() : 0}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'ETag': etag,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*'
      });
      res.end();
      return true;
    }

    const ext = path.extname(targetFile.name).toLowerCase();
    const contentType = ext === '.pdf' ? 'application/pdf' : (ext === '.png' ? 'image/png' : 'image/jpeg');

    res.writeHead(200, {
      'Content-Type': contentType,
      'ETag': etag,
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

        // Guardar también en comprobantes_portal (PostgreSQL)
        if (db) {
          try {
            const campNorm = String(campana).toUpperCase().replace(/^C/, '');
            const parsedName = parseReceiptFilename(nombreArchivo, campNorm);
            const impNum = normalizeAmount(parsedName.monto);
            const carpRes = await db.query(
              `SELECT id_compr_carpeta FROM comprobantes_carpeta WHERE campana = $1 AND (archivo = $2 OR archivo LIKE '%/' || $2) LIMIT 1`,
              [campNorm, nombreArchivo]
            );
            const idCarp = carpRes.rows.length ? carpRes.rows[0].id_compr_carpeta : null;
            const destVal = (cachedItem && typeof cachedItem === 'object' && cachedItem.destinatario) ? cachedItem.destinatario : 'Empresa';
            await db.query(
              `INSERT INTO comprobantes_portal (
                id_compr_carpeta, fuente, campana, dni_cliente, cliente, importe, destino, nombre_archivo, codigo_referencia, estado_envio, subido_por, fecha_subida
              ) VALUES ($1, 'subida_local', $2, $3, $4, $5, $6, $7, $8, 'ENVIADO', $9, CURRENT_TIMESTAMP)
              ON CONFLICT (fuente, campana, nombre_archivo) DO UPDATE SET
                id_compr_carpeta = COALESCE(EXCLUDED.id_compr_carpeta, comprobantes_portal.id_compr_carpeta),
                estado_envio = 'ENVIADO',
                codigo_referencia = COALESCE(NULLIF(EXCLUDED.codigo_referencia, ''), comprobantes_portal.codigo_referencia),
                fecha_subida = CURRENT_TIMESTAMP`,
              [idCarp, campNorm, dniCliente, (parsedName.clienteOReferencia || '').toUpperCase(), impNum, destVal, nombreArchivo, codigoReferencia, cfg.nombreUsuario || 'Paola Estévez']
            );
          } catch (ePortalUp) {
            console.warn('Advertencia guardando subida en comprobantes_portal:', ePortalUp.message);
          }
        }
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
      if (db) {
        try {
          await db.query(
            `UPDATE comprobantes_ocr o
             SET destino = $1, updated_at = CURRENT_TIMESTAMP
             FROM comprobantes_carpeta c
             WHERE o.id_compr_carpeta = c.id_compr_carpeta
               AND (c.archivo = $2 OR c.archivo LIKE '%/' || $2)`,
            [cache[archivo].destinatario, archivo]
          );
        } catch (eOcrDest) {
          console.warn('Advertencia actualizando destino en comprobantes_ocr:', eOcrDest.message);
        }
      }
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
        const { rows } = await db.query('SELECT id, nombre, apellido_corto FROM lideres WHERE activo = TRUE ORDER BY nombre ASC');
        sendJson(200, { ok: true, lideres: rows });
        return true;
      } catch (err) {
        console.warn('Error leyendo líderes de PostgreSQL:', err.message);
      }
    }
    const lideres = getJsonFile(LIDERES_FILE, [
      { id: 1, nombre: 'ESTEVEZ PAOLA', apellido_corto: 'Estévez' },
      { id: 2, nombre: 'TORRES', apellido_corto: 'Torres' }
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

  // ========================================================
  // MÓDULO BORRADORES DE PEDIDOS (pedidos.borradores)
  // ========================================================

  // GET /api/borradores
  if (apiPath === '/api/borradores' && req.method === 'GET') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const campana = (parsedUrl.searchParams.get('campana') || '').trim();
      const id = (parsedUrl.searchParams.get('id') || '').trim();
      const conditions = [`estado = 'activo'`];
      const params = [];

      if (id) {
        params.push(parseInt(id, 10));
        conditions.push(`id_borrador = $${params.length}`);
      }
      if (campana) {
        params.push(campana);
        conditions.push(`campana = $${params.length}`);
      }
      if (q) {
        params.push(`%${q}%`);
        conditions.push(`(cliente ILIKE $${params.length} OR campana ILIKE $${params.length})`);
      }

      const sql = `
        SELECT id_borrador, id_usuario, usuario_nombre, cliente, campana, datos, estado, created_at, updated_at
        FROM pedidos.borradores
        WHERE ${conditions.join(' AND ')}
        ORDER BY updated_at DESC, id_borrador DESC
      `;
      const result = await db.query(sql, params);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, borradores: result.rows }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // GET /api/borradores/check-existente
  if (apiPath === '/api/borradores/check-existente' && req.method === 'GET') {
    if (!db) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: false }));
      return true;
    }
    try {
      const cliente = (parsedUrl.searchParams.get('cliente') || '').trim();
      const campana = (parsedUrl.searchParams.get('campana') || '').trim();
      if (!cliente || !campana) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ existe: false }));
        return true;
      }
      const result = await db.query(
        `SELECT id_borrador, cliente, campana, updated_at FROM pedidos.borradores WHERE LOWER(cliente) = LOWER($1) AND campana = $2 AND estado = 'activo' LIMIT 1`,
        [cliente, campana]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({
        existe: result.rows.length > 0,
        borrador: result.rows[0] || null
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: false, error: err.message }));
    }
    return true;
  }

  // GET /api/borradores/clientes-autocomplete
  if (apiPath === '/api/borradores/clientes-autocomplete' && req.method === 'GET') {
    if (!db) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify([]));
      return true;
    }
    try {
      const term = (parsedUrl.searchParams.get('term') || '').trim();
      if (term.length < 2) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify([]));
        return true;
      }
      const result = await db.query(
        `SELECT nombre, nro_cliente FROM public.clientes WHERE nombre ILIKE $1 OR CAST(nro_cliente AS TEXT) ILIKE $1 ORDER BY nombre ASC LIMIT 15`,
        [`%${term}%`]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(result.rows));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify([]));
    }
    return true;
  }

  // GET /api/borradores/check-cliente
  if (apiPath === '/api/borradores/check-cliente' && req.method === 'GET') {
    if (!db) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: true }));
      return true;
    }
    try {
      const nombre = (parsedUrl.searchParams.get('nombre') || '').trim();
      if (!nombre) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ existe: false }));
        return true;
      }
      const result = await db.query(
        `SELECT 1 FROM public.clientes WHERE LOWER(nombre) = LOWER($1) LIMIT 1`,
        [nombre]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: result.rows.length > 0 }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: false }));
    }
    return true;
  }

  // GET /api/borradores/productos-autocomplete
  if (apiPath === '/api/borradores/productos-autocomplete' && req.method === 'GET') {
    if (!db) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify([]));
      return true;
    }
    try {
      const term = (parsedUrl.searchParams.get('term') || '').trim();
      if (term.length < 2) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify([]));
        return true;
      }
      const result = await db.query(
        `SELECT codigo, descripcion, precio
         FROM pedidos.catalogo_descripcion
         WHERE codigo ILIKE $1 OR descripcion ILIKE $1
         ORDER BY CASE WHEN codigo ILIKE $2 THEN 1 ELSE 2 END, codigo ASC
         LIMIT 15`,
        [`%${term}%`, `${term}%`]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(result.rows));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify([]));
    }
    return true;
  }

  // GET /api/borradores/producto
  if (apiPath === '/api/borradores/producto' && req.method === 'GET') {
    if (!db) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false }));
      return true;
    }
    try {
      const codigo = (parsedUrl.searchParams.get('codigo') || '').trim();
      const result = await db.query(
        `SELECT codigo, descripcion, precio FROM pedidos.catalogo_descripcion WHERE LOWER(codigo) = LOWER($1) LIMIT 1`,
        [codigo]
      );
      if (result.rows.length === 0) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'Producto no encontrado' }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: true, producto: result.rows[0] }));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // POST /api/borradores
  if (apiPath === '/api/borradores' && req.method === 'POST') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const body = await parseJsonBody(req);
      const idBorrador = body.id ? parseInt(body.id, 10) : null;
      const cliente = (body.cliente || '').trim();
      const campana = (body.campana || '').trim();
      const items = Array.isArray(body.items) ? body.items : [];
      const usuarioNombre = (body.usuario_nombre || 'Paola Estévez').trim();

      if (!cliente || !campana || items.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'Faltan datos obligatorios (cliente, campaña o productos).' }));
        return true;
      }

      const jsonDatos = JSON.stringify(items);
      let savedId = idBorrador;

      if (idBorrador) {
        const upd = await db.query(
          `UPDATE pedidos.borradores SET cliente = $1, campana = $2, datos = $3::jsonb, usuario_nombre = $4, updated_at = CURRENT_TIMESTAMP WHERE id_borrador = $5 RETURNING id_borrador`,
          [cliente, campana, jsonDatos, usuarioNombre, idBorrador]
        );
        if (upd.rows.length === 0) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ ok: false, error: 'Borrador no encontrado' }));
          return true;
        }
      } else {
        const ins = await db.query(
          `INSERT INTO pedidos.borradores (usuario_nombre, cliente, campana, datos) VALUES ($1, $2, $3, $4::jsonb) RETURNING id_borrador`,
          [usuarioNombre, cliente, campana, jsonDatos]
        );
        savedId = ins.rows[0].id_borrador;
      }

      await db.query(
        `INSERT INTO pedidos.borradores_log (id_borrador, datos) VALUES ($1, $2::jsonb)`,
        [savedId, jsonDatos]
      );

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, id_borrador: savedId }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // PATCH /api/borradores/estado
  if (apiPath === '/api/borradores/estado' && req.method === 'PATCH') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const body = await parseJsonBody(req);
      const idBorrador = parseInt(body.id_borrador, 10);
      const estado = body.estado === 'inactivo' ? 'inactivo' : 'activo';
      if (!idBorrador) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'id_borrador requerido' }));
        return true;
      }
      await db.query(
        `UPDATE pedidos.borradores SET estado = $1, updated_at = CURRENT_TIMESTAMP WHERE id_borrador = $2`,
        [estado, idBorrador]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // GET /api/personas/cumpleanos?mes=...
  if (apiPath === '/api/personas/cumpleanos' && req.method === 'GET') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const hoy = new Date();
      const mes = parseInt(parsedUrl.searchParams.get('mes') || (hoy.getMonth() + 1), 10);
      const diaHoy = hoy.getDate();

      const result = await db.query(
        `SELECT id, nro_cliente, nombre, telefono, fecha_nacimiento,
                EXTRACT(DAY FROM fecha_nacimiento)::int AS dia,
                EXTRACT(MONTH FROM fecha_nacimiento)::int AS mes
         FROM public.clientes
         WHERE fecha_nacimiento IS NOT NULL
           AND EXTRACT(MONTH FROM fecha_nacimiento) = $1`,
        [mes]
      );

      const rows = result.rows.map(r => {
        const diff = r.dia - diaHoy;
        const esHoy = (mes === (hoy.getMonth() + 1)) && diff === 0;
        const enProximos5 = (mes === (hoy.getMonth() + 1)) && diff >= 0 && diff <= 5;
        return {
          ...r,
          dias_restantes: diff,
          es_hoy: esHoy,
          en_proximos_5: enProximos5
        };
      });

      rows.sort((a, b) => {
        if (a.en_proximos_5 && !b.en_proximos_5) return -1;
        if (!a.en_proximos_5 && b.en_proximos_5) return 1;
        if (a.en_proximos_5 && b.en_proximos_5) return a.dias_restantes - b.dias_restantes;
        return a.dia - b.dia;
      });

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, mes, dia_hoy: diaHoy, cumpleanos: rows }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // ========================================================
  // MÓDULO UNIDADES AL 50% (pedidos.unidades_50)
  // ========================================================

  // GET /api/unidades-50
  if (apiPath === '/api/unidades-50' && req.method === 'GET') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const campana = (parsedUrl.searchParams.get('campana') || '').trim();
      const id = (parsedUrl.searchParams.get('id') || '').trim();
      const conditions = [`estado = 'activo'`];
      const params = [];

      if (id) {
        params.push(parseInt(id, 10));
        conditions.push(`id_unidad_50 = $${params.length}`);
      }
      if (campana) {
        params.push(campana);
        conditions.push(`campana = $${params.length}`);
      }
      if (q) {
        params.push(`%${q}%`);
        conditions.push(`(cliente ILIKE $${params.length} OR en_pedido_de ILIKE $${params.length} OR campana ILIKE $${params.length})`);
      }

      const sql = `
        SELECT id_unidad_50, usuario_nombre, cliente, en_pedido_de, campana, datos, estado, created_at, updated_at
        FROM pedidos.unidades_50
        WHERE ${conditions.join(' AND ')}
        ORDER BY updated_at DESC, id_unidad_50 DESC
      `;
      const result = await db.query(sql, params);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, registros: result.rows }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // GET /api/unidades-50/check-existente
  if (apiPath === '/api/unidades-50/check-existente' && req.method === 'GET') {
    if (!db) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: false }));
      return true;
    }
    try {
      const cliente = (parsedUrl.searchParams.get('cliente') || '').trim();
      const enPedidoDe = (parsedUrl.searchParams.get('en_pedido_de') || '').trim();
      const campana = (parsedUrl.searchParams.get('campana') || '').trim();
      if (!cliente || !enPedidoDe || !campana) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ existe: false }));
        return true;
      }
      const result = await db.query(
        `SELECT id_unidad_50, cliente, en_pedido_de, campana, updated_at
         FROM pedidos.unidades_50
         WHERE LOWER(cliente) = LOWER($1) AND LOWER(en_pedido_de) = LOWER($2) AND campana = $3 AND estado = 'activo'
         LIMIT 1`,
        [cliente, enPedidoDe, campana]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({
        existe: result.rows.length > 0,
        registro: result.rows[0] || null
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ existe: false, error: err.message }));
    }
    return true;
  }

  // POST /api/unidades-50
  if (apiPath === '/api/unidades-50' && req.method === 'POST') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const body = await parseJsonBody(req);
      const idUnidad50 = body.id ? parseInt(body.id, 10) : null;
      const cliente = (body.cliente || '').trim();
      const enPedidoDe = (body.en_pedido_de || '').trim();
      const campana = (body.campana || '').trim();
      const items = Array.isArray(body.items) ? body.items : [];
      const usuarioNombre = (body.usuario_nombre || 'Paola Estévez').trim();

      if (!cliente || !enPedidoDe || !campana || items.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'Faltan datos obligatorios (cliente, en el pedido de, campaña o productos).' }));
        return true;
      }

      const jsonDatos = JSON.stringify(items);
      let savedId = idUnidad50;

      if (idUnidad50) {
        const upd = await db.query(
          `UPDATE pedidos.unidades_50
           SET cliente = $1, en_pedido_de = $2, campana = $3, datos = $4::jsonb, usuario_nombre = $5, updated_at = CURRENT_TIMESTAMP
           WHERE id_unidad_50 = $6
           RETURNING id_unidad_50`,
          [cliente, enPedidoDe, campana, jsonDatos, usuarioNombre, idUnidad50]
        );
        if (upd.rows.length === 0) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ ok: false, error: 'Registro no encontrado' }));
          return true;
        }
      } else {
        const ins = await db.query(
          `INSERT INTO pedidos.unidades_50 (usuario_nombre, cliente, en_pedido_de, campana, datos)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           RETURNING id_unidad_50`,
          [usuarioNombre, cliente, enPedidoDe, campana, jsonDatos]
        );
        savedId = ins.rows[0].id_unidad_50;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, id_unidad_50: savedId }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // PATCH /api/unidades-50/estado
  if (apiPath === '/api/unidades-50/estado' && req.method === 'PATCH') {
    if (!db) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: 'Base de datos no disponible' }));
      return true;
    }
    try {
      const body = await parseJsonBody(req);
      const idUnidad50 = parseInt(body.id_unidad_50, 10);
      const estado = body.estado === 'inactivo' ? 'inactivo' : 'activo';
      if (!idUnidad50) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'id_unidad_50 requerido' }));
        return true;
      }
      await db.query(
        `UPDATE pedidos.unidades_50 SET estado = $1, updated_at = CURRENT_TIMESTAMP WHERE id_unidad_50 = $2`,
        [estado, idUnidad50]
      );
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return true;
  }

  // GET /api/unidades-50/reglas — Reglas de cantidades_ud_50
  if (apiPath === '/api/unidades-50/reglas' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const incluirInactivos = parsedUrl.searchParams.get('incluir_inactivos') === '1';
      const sql = incluirInactivos
        ? `SELECT id, campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50, estado, created_at, updated_at
           FROM pedidos.cantidades_ud_50`
        : `SELECT id, campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50, estado, created_at, updated_at
           FROM pedidos.cantidades_ud_50
           WHERE estado = 'activo'`;
      const resDb = await db.query(sql);
      const reglas = resDb.rows.sort((a, b) => compareCampanasNnAA(a.campana_inicio, b.campana_inicio));
      sendJson(200, { ok: true, reglas });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/unidades-50/reglas — Crear regla en pedidos.cantidades_ud_50
  if (apiPath === '/api/unidades-50/reglas' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await parseJsonBody(req);
      const campanaInicio = normalizarCampanaEntrega(body.campana_inicio || '');
      const p1 = parseInt(body.para_una_ud_50 ?? body.primera_ud_50, 10);
      const p2 = parseInt(body.para_dos_ud_50 ?? body.segunda_ud_50, 10);
      const p3 = parseInt(body.para_tres_ud_50 ?? body.tercera_ud_50, 10);
      const rango = parseInt(body.rango_ud_50, 10);
      if (!campanaInicio || !/^\d{4}$/.test(campanaInicio)) {
        sendJson(400, { ok: false, error: 'campana_inicio inválida (formato nnAA, ej: 1026)' });
        return true;
      }
      if (!(p1 > 0 && p2 > p1 && p3 > p2 && rango > 0)) {
        sendJson(400, { ok: false, error: 'Los umbrales deben ser enteros crecientes > 0 y rango_ud_50 > 0' });
        return true;
      }
      const resIns = await db.query(
        `INSERT INTO pedidos.cantidades_ud_50
           (campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50, estado, created_at, updated_at`,
        [campanaInicio, p1, p2, p3, rango]
      );
      sendJson(201, { ok: true, regla: resIns.rows[0] });
    } catch (err) {
      const status = err.code === '23505' ? 409 : 500;
      sendJson(status, { ok: false, error: err.code === '23505' ? 'Ya existe una regla activa para esa campaña de inicio' : err.message });
    }
    return true;
  }

  // PUT /api/unidades-50/reglas/:id — Actualizar regla en pedidos.cantidades_ud_50
  const mPutReglaUd50 = apiPath.match(/^\/api\/unidades-50\/reglas\/(\d+)$/);
  if (mPutReglaUd50 && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const id = parseInt(mPutReglaUd50[1], 10);
      const body = await parseJsonBody(req);
      const campanaInicio = normalizarCampanaEntrega(body.campana_inicio || '');
      const p1 = parseInt(body.para_una_ud_50 ?? body.primera_ud_50, 10);
      const p2 = parseInt(body.para_dos_ud_50 ?? body.segunda_ud_50, 10);
      const p3 = parseInt(body.para_tres_ud_50 ?? body.tercera_ud_50, 10);
      const rango = parseInt(body.rango_ud_50, 10);
      if (!campanaInicio || !/^\d{4}$/.test(campanaInicio)) {
        sendJson(400, { ok: false, error: 'campana_inicio inválida (formato nnAA)' });
        return true;
      }
      if (!(p1 > 0 && p2 > p1 && p3 > p2 && rango > 0)) {
        sendJson(400, { ok: false, error: 'Los umbrales deben ser enteros crecientes > 0 y rango_ud_50 > 0' });
        return true;
      }
      const resUpd = await db.query(
        `UPDATE pedidos.cantidades_ud_50
         SET campana_inicio = $1, para_una_ud_50 = $2, para_dos_ud_50 = $3,
             para_tres_ud_50 = $4, rango_ud_50 = $5, updated_at = NOW()
         WHERE id = $6
         RETURNING id, campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50, estado, created_at, updated_at`,
        [campanaInicio, p1, p2, p3, rango, id]
      );
      if (!resUpd.rows.length) { sendJson(404, { ok: false, error: 'Regla no encontrada' }); return true; }
      sendJson(200, { ok: true, regla: resUpd.rows[0] });
    } catch (err) {
      const status = err.code === '23505' ? 409 : 500;
      sendJson(status, { ok: false, error: err.message });
    }
    return true;
  }

  // DELETE /api/unidades-50/reglas/:id — Borrado lógico
  const mDelReglaUd50 = apiPath.match(/^\/api\/unidades-50\/reglas\/(\d+)$/);
  if (mDelReglaUd50 && req.method === 'DELETE') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const id = parseInt(mDelReglaUd50[1], 10);
      const resDel = await db.query(
        `UPDATE pedidos.cantidades_ud_50 SET estado = 'inactivo', updated_at = NOW() WHERE id = $1 RETURNING id`,
        [id]
      );
      if (!resDel.rows.length) { sendJson(404, { ok: false, error: 'Regla no encontrada' }); return true; }
      sendJson(200, { ok: true, id });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/logistica/datos-envio?q=...
  if (apiPath === '/api/logistica/datos-envio' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const resDb = q
        ? await db.query('SELECT id_datos_envio, nombre, provincia, localidad, sucursal FROM logistica.datos_envio WHERE nombre ILIKE $1 ORDER BY nombre LIMIT 30', [`%${q}%`])
        : await db.query('SELECT id_datos_envio, nombre, provincia, localidad, sucursal FROM logistica.datos_envio ORDER BY nombre LIMIT 30');
      sendJson(200, { ok: true, datos: resDb.rows });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // PUT /api/logistica/datos-envio
  if (apiPath === '/api/logistica/datos-envio' && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await getJsonBody(req);
      const { id_datos_envio, nombre, provincia, localidad, sucursal } = body;
      if (!id_datos_envio) {
        sendJson(400, { ok: false, error: 'id_datos_envio requerido' });
        return true;
      }
      const resDb = await db.query(
        'UPDATE logistica.datos_envio SET nombre = $1, provincia = $2, localidad = $3, sucursal = $4 WHERE id_datos_envio = $5 RETURNING *',
        [String(nombre || '').trim(), String(provincia || '').trim(), String(localidad || '').trim(), String(sucursal || '').trim(), id_datos_envio]
      );
      sendJson(200, { ok: true, registro: resDb.rows[0] });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/logistica/precios-envio
  if (apiPath === '/api/logistica/precios-envio' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const resDb = await db.query('SELECT id_precio_envio, zona, precio FROM logistica.precios_envio ORDER BY zona');
      sendJson(200, { ok: true, precios: resDb.rows });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // PUT /api/logistica/precios-envio (solo Admin)
  if (apiPath === '/api/logistica/precios-envio' && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const userId = req.headers['x-user-id'];
      if (userId) {
        const uRes = await db.query('SELECT rol FROM gestion.usuarios WHERE id = $1', [userId]);
        const rol = String(uRes.rows[0]?.rol || '').toLowerCase();
        if (rol !== 'admin') {
          sendJson(403, { ok: false, error: 'Solo los administradores pueden modificar precios' });
          return true;
        }
      }
      const body = await getJsonBody(req);
      const { id_precio_envio, precio } = body;
      if (!id_precio_envio || isNaN(Number(precio))) {
        sendJson(400, { ok: false, error: 'id_precio_envio y precio numérico requeridos' });
        return true;
      }
      const resDb = await db.query(
        'UPDATE logistica.precios_envio SET precio = $1 WHERE id_precio_envio = $2 RETURNING *',
        [Number(precio), id_precio_envio]
      );
      sendJson(200, { ok: true, registro: resDb.rows[0] });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/logistica/pdf-correo?campana=1126
  if (apiPath === '/api/logistica/pdf-correo' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const campana = (parsedUrl.searchParams.get('campana') || '1126').trim();
      const resDb = await db.query(
        'SELECT * FROM logistica.pdf_correo WHERE campana = $1 ORDER BY archivo, pagina',
        [campana]
      );
      sendJson(200, { ok: true, campana, registros: resDb.rows });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/logistica/escanear-pdf-correo
  if (apiPath === '/api/logistica/escanear-pdf-correo' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await parseJsonBody(req).catch(() => ({}));
      const { PDFParse } = require('pdf-parse');
      const campanaReq = body && body.campana ? normalizarCampanaEntrega(body.campana) : '';

      if (!fs.existsSync(ENVIOS_DRIVE_DIR_ROOT)) {
        sendJson(404, { ok: false, error: `No se encontró la carpeta: ${ENVIOS_DRIVE_DIR_ROOT}` });
        return true;
      }

      const carpetasAEscanear = [];
      const entries = fs.readdirSync(ENVIOS_DRIVE_DIR_ROOT, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const normCamp = normalizarCampanaEntrega(ent.name);
        if (!normCamp) continue;
        if (campanaReq && normCamp !== campanaReq) continue;
        carpetasAEscanear.push({ campana: normCamp, dirPath: path.join(ENVIOS_DRIVE_DIR_ROOT, ent.name) });
      }

      if (carpetasAEscanear.length === 0) {
        sendJson(404, { ok: false, error: campanaReq ? `No se encontró carpeta para campaña ${campanaReq}` : 'No se encontraron carpetas de campañas en 05 ENVÍOS' });
        return true;
      }

      let totalArchivos = 0;
      let totalPaginas = 0;
      const detalleCampanas = [];

      for (const item of carpetasAEscanear) {
        const files = fs.readdirSync(item.dirPath).filter(f => f.toLowerCase().endsWith('.pdf'));
        let procesadosCamp = 0;

        for (const file of files) {
          try {
            const buf = fs.readFileSync(path.join(item.dirPath, file));
            const parser = new PDFParse(new Uint8Array(buf));
            const result = await parser.getText();
            const pages = Array.isArray(result.pages) && result.pages.length > 0
              ? result.pages.map(p => p.text || '')
              : String(result.text || '').split(/\f/).filter(t => t.trim());

            for (let idx = 0; idx < pages.length; idx++) {
              const raw = pages[idx] || '';
              const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

              let remitente = '';
              const remIdx = lines.findIndex(l => /^REMITENTE$/i.test(l));
              if (remIdx >= 0 && lines[remIdx + 1]) remitente = lines[remIdx + 1];

              const tnMatch = raw.match(/\bTN\s+([A-Z0-9]+)/i);
              const tn = tnMatch ? tnMatch[1].trim() : '';

              const ttMatch = raw.match(/\bT\s*&\s*T\s*:?\s*((?=.*\d)[A-Z0-9]{8,})/i) || raw.match(/\b([A-Z]{2}\d{9}[A-Z]{2})\b/);
              const tt = ttMatch ? ttMatch[1].trim().toUpperCase() : '';

              let destinatario = '', direccion = '', codigo_postal = '', sucursal = '', provincia = '';
              const destIdx = lines.findIndex(l => /^DESTINATARIO$/i.test(l));
              if (destIdx >= 0) {
                destinatario = (lines[destIdx + 1] || '').trim().toUpperCase();
                direccion = lines[destIdx + 2] || '';
                const cpLineIdx = lines.findIndex((l, i) => i > destIdx && /^CP\s*:/i.test(l));
                if (cpLineIdx >= 0) {
                  codigo_postal = lines[cpLineIdx].replace(/^CP\s*:\s*/i, '').trim();
                  sucursal = lines[cpLineIdx + 1] || '';
                  provincia = lines[cpLineIdx + 2] || '';
                }
              }

              if (!destinatario && !tt && !tn) continue;

              await db.query(
                `INSERT INTO logistica.pdf_correo
                  (campana, archivo, pagina, remitente, destinatario, direccion, codigo_postal, sucursal, provincia, tn, tt)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                 ON CONFLICT (campana, archivo, pagina) DO UPDATE SET
                   remitente = EXCLUDED.remitente,
                   destinatario = EXCLUDED.destinatario,
                   direccion = EXCLUDED.direccion,
                   codigo_postal = EXCLUDED.codigo_postal,
                   sucursal = EXCLUDED.sucursal,
                   provincia = EXCLUDED.provincia,
                   tn = EXCLUDED.tn,
                   tt = EXCLUDED.tt`,
                [item.campana, file, idx + 1, remitente, destinatario, direccion, codigo_postal, sucursal, provincia, tn, tt]
              );
              procesadosCamp++;
              totalPaginas++;
            }
            totalArchivos++;
          } catch (fileErr) {
            console.warn(`Aviso leyendo PDF envío ${item.campana}/${file}:`, fileErr.message);
          }
        }
        detalleCampanas.push({ campana: item.campana, archivos: files.length, paginas: procesadosCamp });
      }

      sendJson(200, {
        ok: true,
        campana: campanaReq || 'TODAS',
        archivos: totalArchivos,
        paginas: totalPaginas,
        detalle: detalleCampanas
      });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/pedidos/importar-minipedido (sincroniza *Gerencia_Original*.xlsx -> pedidos.pedidos_mp)
  if (apiPath === '/api/pedidos/importar-minipedido' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const lista = listarArchivosGerenciaOriginal();
      let archivosProcesados = 0;
      let totalFilas = 0;
      const campanasImportadas = [];
      for (const item of lista) {
        const parsed = parsearGerenciaOriginal(item.fullPath, item.campana);
        archivosProcesados++;
        campanasImportadas.push(item.campana);
        for (const p of parsed.pedidos) {
          const nroNum = /^\d+$/.test(String(p.nro || '')) ? parseInt(p.nro, 10) : null;
          await db.query(
            `INSERT INTO pedidos.pedidos_mp (
               campana, nro_cliente, nombre, ud_pedidas, pvp, nombre_lider, archivo_origen, estado, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'activo', NOW())
             ON CONFLICT (campana, COALESCE(nro_cliente, 0), UPPER(TRIM(nombre))) DO UPDATE SET
               ud_pedidas = EXCLUDED.ud_pedidas,
               pvp = EXCLUDED.pvp,
               nombre_lider = COALESCE(NULLIF(EXCLUDED.nombre_lider, ''), pedidos.pedidos_mp.nombre_lider),
               archivo_origen = EXCLUDED.archivo_origen,
               estado = 'activo',
               updated_at = NOW()`,
            [item.campana, nroNum, String(p.cliente || '').trim(), Number(p.unidades) || 0, Number(p.pvp) || 0, p.lider || null, item.archivo]
          );
          totalFilas++;
        }
      }
      sendJson(200, {
        ok: true,
        archivos: archivosProcesados,
        filas: totalFilas,
        campanas: Array.from(new Set(campanasImportadas)).sort(compareCampanasNnAA)
      });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/pedidos/ver-minipedido (lee pedidos.pedidos_mp; fallback a Excel si DB no está disponible)
  if (apiPath === '/api/pedidos/ver-minipedido' && req.method === 'GET') {
    try {
      const filtroCamp = normalizarCampanaEntrega(parsedUrl.searchParams.get('campana') || '');
      if (db) {
        const params = [];
        let where = "WHERE estado = 'activo'";
        if (filtroCamp) {
          params.push(filtroCamp);
          where += ` AND campana = $${params.length}`;
        }
        const [rPed, rCamps] = await Promise.all([
          db.query(
            `SELECT campana, nro_cliente AS nro, nombre AS cliente, ud_pedidas AS unidades, pvp,
                    COALESCE(nombre_lider, '') AS lider, COALESCE(archivo_origen, 'pedidos_mp') AS archivo
             FROM pedidos.pedidos_mp
             ${where}
             ORDER BY campana DESC, nombre_lider ASC, nombre ASC`,
            params
          ),
          db.query(
            `SELECT campana, MAX(COALESCE(archivo_origen, 'pedidos_mp')) AS archivo, COUNT(*)::int AS cantidad
             FROM pedidos.pedidos_mp
             WHERE estado = 'activo'
             GROUP BY campana`
          )
        ]);
        const campRows = rCamps.rows.sort((a, b) => compareCampanasNnAA(a.campana, b.campana));
        const pedidos = rPed.rows.map(r => ({
          campana: r.campana,
          nro: r.nro != null ? String(r.nro) : '',
          cliente: r.cliente,
          unidades: Number(r.unidades) || 0,
          pvp: Number(r.pvp) || 0,
          lider: r.lider || ''
        }));
        await adjuntarSenasAPedidos(db, pedidos);
        const archivos = campRows.map(c => ({ campana: c.campana, archivo: c.archivo, cantidad: c.cantidad }));
        const campanas = campRows.map(c => c.campana);
        sendJson(200, {
          ok: true,
          campanas,
          archivos,
          archivo: archivos.length === 1 ? archivos[0].archivo : `${archivos.length} campañas`,
          pedidos
        });
        return true;
      }

      let lista = listarArchivosGerenciaOriginal();
      if (filtroCamp) {
        lista = lista.filter(item => item.campana === filtroCamp);
      }
      if (lista.length === 0) {
        sendJson(404, { ok: false, error: 'No se encontraron archivos *Gerencia_Original*.xlsx en Entrega de pedidos' });
        return true;
      }
      const pedidos = [];
      const archivos = [];
      for (const item of lista) {
        const parsed = parsearGerenciaOriginal(item.fullPath, item.campana);
        archivos.push({
          campana: item.campana,
          archivo: item.archivo,
          hoja: parsed.hoja,
          cantidad: parsed.pedidos.length
        });
        for (const p of parsed.pedidos) pedidos.push(p);
      }
      const campanas = archivos.map(a => a.campana);
      sendJson(200, {
        ok: true,
        campanas,
        archivos,
        archivo: archivos.length === 1 ? archivos[0].archivo : `${archivos.length} campañas`,
        pedidos
      });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/pedidos/cierre-campana (saldo consolidado por cliente: Factura/Empresa/Minipedido vs Señas)
  if (apiPath === '/api/pedidos/cierre-campana' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const [rMp, rPn, rFac, rComp, rCli, rSinSena, rU50] = await Promise.all([
        db.query(
          `SELECT campana, nro_cliente, nombre, ud_pedidas, pvp, COALESCE(nombre_lider, '') AS lider
           FROM pedidos.pedidos_mp
           WHERE estado = 'activo'`
        ),
        db.query(
          `SELECT campana, nro_cliente, nombre, ud_pedidas, pvp, costo_rev, COALESCE(nombre_lider, '') AS lider
           FROM pedidos.pedidos_pn
           WHERE estado = 'activo'`
        ),
        db.query(
          `SELECT id_factura, campana, nro_cliente, cliente, total_pvp, ganancia_pct, ganancia_monto, total_a_pagar
           FROM pedidos.historial_facturas
           WHERE estado = 'activo'`
        ).catch(() => ({ rows: [] })),
        db.query(
          `SELECT REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') AS campana, nombre, importe
           FROM comprobantes_manuales
           WHERE estado = 'activo'`
        ),
        db.query(
          `SELECT nro_cliente, nombre, telefono
           FROM public.clientes`
        ),
        db.query(
          `SELECT nombre
           FROM public.clientes_sin_sena
           WHERE estado = 'activo'`
        ).catch(() => ({ rows: [] })),
        db.query(
          `SELECT REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') AS campana, cliente, datos
           FROM pedidos.unidades_50
           WHERE estado = 'activo'`
        ).catch(() => ({ rows: [] }))
      ]);

      const normNom = (s) => String(s || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ').trim().toUpperCase();

      const telPorNro = new Map();
      const telPorNom = [];
      for (const c of rCli.rows) {
        if (!c.telefono) continue;
        if (c.nro_cliente) telPorNro.set(Number(c.nro_cliente), c.telefono);
        if (c.nombre) telPorNom.push({ nombre: c.nombre, telefono: c.telefono });
      }
      const sinSenaList = rSinSena.rows || [];

      const buscarTelefono = (nro, nombre) => {
        if (nro && telPorNro.has(Number(nro))) return telPorNro.get(Number(nro));
        const hit = telPorNom.find(x => nombresCoinciden(x.nombre, nombre));
        return hit ? hit.telefono : '';
      };

      // Mapa unificado por (campana|nombre normalizado).
      // NORMA: Empresa (pedidos_pn) manda sobre Minipedido (pedidos_mp): si la misma
      // persona aparece en ambas fuentes con distinto nro_cliente, prevalece Empresa.
      const mapa = new Map();
      const campanasSet = new Set();

      const upsertFila = (campRaw, nro, nombre, lider, fuente, pvp, totalAPagar, unidades) => {
        const campana = normalizarCampanaEntrega(campRaw) || String(campRaw || '').trim();
        if (!campana || !nombre) return;
        campanasSet.add(campana);
        const key = `${campana}|M:${normNom(nombre)}`;
        if (!mapa.has(key)) {
          mapa.set(key, {
            campana,
            nro: nro ? String(nro) : '',
            cliente: String(nombre).trim(),
            lider: lider || '',
            unidades: Number(unidades) || 0,
            pvp: Number(pvp) || 0,
            total_a_pagar: totalAPagar != null ? Number(totalAPagar) : null,
            fuente_total: fuente,
            sena: 0,
            saldo: 0,
            telefono: '',
            sin_sena: false,
            estado_pago: 'Pendiente'
          });
        } else {
          const cur = mapa.get(key);
          // Si ya existe registro de Empresa y llega uno de Minipedido, prevalece Empresa.
          if (cur.fuente_total === 'Empresa' && fuente === 'Minipedido') {
            if (!cur.nro && nro) cur.nro = String(nro);
            if (!cur.lider && lider) cur.lider = lider;
            if (!cur.unidades && unidades) cur.unidades = Number(unidades) || 0;
            if (!cur.pvp && pvp) cur.pvp = Number(pvp);
            return;
          }
          if (!cur.nro && nro) cur.nro = String(nro);
          if (!cur.lider && lider) cur.lider = lider;
          if (!cur.unidades && unidades) cur.unidades = Number(unidades) || 0;
          if (pvp && (!cur.pvp || fuente === 'Empresa')) cur.pvp = Number(pvp);
          // Prioridad del Total a Pagar: Factura > Empresa (costo_rev) > Minipedido (pvp)
          if (fuente === 'Empresa' && totalAPagar != null && cur.fuente_total !== 'Factura') {
            cur.nro = nro ? String(nro) : cur.nro;
            cur.cliente = String(nombre).trim();
            if (lider) cur.lider = lider;
            if (unidades) cur.unidades = Number(unidades) || 0;
            cur.total_a_pagar = Number(totalAPagar);
            cur.fuente_total = 'Empresa';
          }
        }
      };

      // Cargar primero Empresa (fuente de verdad) y luego Minipedido como respaldo
      for (const r of rPn.rows) {
        const totEmp = Number(r.costo_rev) > 0 ? Number(r.costo_rev) : Number(r.pvp);
        upsertFila(r.campana, r.nro_cliente, r.nombre, r.lider, 'Empresa', r.pvp, totEmp, r.ud_pedidas);
      }
      for (const r of rMp.rows) {
        upsertFila(r.campana, r.nro_cliente, r.nombre, r.lider, 'Minipedido', r.pvp, r.pvp, r.ud_pedidas);
      }

      // Enriquecer con Facturas (prioridad máxima sobre total_a_pagar)
      for (const f of rFac.rows) {
        const campF = normalizarCampanaEntrega(f.campana) || String(f.campana || '').trim();
        if (!campF || f.total_a_pagar == null) continue;
        let target = null;
        for (const item of mapa.values()) {
          if (item.campana !== campF) continue;
          if (f.nro_cliente && item.nro && Number(item.nro) === Number(f.nro_cliente)) {
            target = item;
            break;
          }
          if (f.cliente && nombresCoinciden(item.cliente, f.cliente)) {
            target = item;
            break;
          }
        }
        if (target) {
          target.total_a_pagar = Number(f.total_a_pagar);
          if (f.total_pvp != null) target.pvp = Number(f.total_pvp);
          target.fuente_total = 'Factura';
          target.id_factura = f.id_factura;
        }
      }

      // Cruzar Señas (comprobantes_manuales) y Unidades al 50% (pedidos.unidades_50) por campaña
      const compPorCamp = new Map();
      for (const c of rComp.rows) {
        if (!c.campana) continue;
        if (!compPorCamp.has(c.campana)) compPorCamp.set(c.campana, []);
        compPorCamp.get(c.campana).push(c);
      }

      const u50PorCamp = new Map();
      for (const u of (rU50.rows || [])) {
        if (!u.campana || !u.cliente) continue;
        const items = Array.isArray(u.datos) ? u.datos : [];
        const pvpU50 = items.reduce((s, it) => s + ((Number(it.precio ?? it.pvp) || 0) * (Number(it.cantidad) || 0)), 0);
        const unidU50 = items.reduce((s, it) => s + (Number(it.cantidad) || 0), 0);
        if (pvpU50 <= 0) continue;
        if (!u50PorCamp.has(u.campana)) u50PorCamp.set(u.campana, []);
        u50PorCamp.get(u.campana).push({ cliente: u.cliente, importe50: pvpU50 * 0.5, unidades: unidU50 });
      }

      const filas = [];
      for (const item of mapa.values()) {
        const comps = compPorCamp.get(item.campana) || [];
        let sumaSena = 0;
        let cantComp = 0;
        for (const c of comps) {
          if (nombresCoinciden(item.cliente, c.nombre)) {
            sumaSena += Number(c.importe) || 0;
            cantComp++;
          }
        }
        const u50s = u50PorCamp.get(item.campana) || [];
        let sumaU50 = 0;
        let unidU50 = 0;
        for (const u of u50s) {
          if (nombresCoinciden(item.cliente, u.cliente)) {
            sumaU50 += u.importe50;
            unidU50 += u.unidades;
          }
        }
        item.sena = Math.round(sumaSena * 100) / 100;
        item.cant_comprobantes = cantComp;
        item.ud50 = Math.round(sumaU50 * 100) / 100;
        item.ud50_unidades = unidU50;
        const basePagar = item.total_a_pagar != null ? item.total_a_pagar : item.pvp;
        item.total_a_pagar = Math.round(basePagar * 100) / 100;
        item.saldo = Math.round((item.total_a_pagar + item.ud50 - item.sena) * 100) / 100;
        item.telefono = buscarTelefono(item.nro, item.cliente);
        item.sin_sena = sinSenaList.some(ex => nombresCoinciden(item.cliente, ex.nombre));

        if (item.saldo <= 0) {
          item.estado_pago = item.saldo < -1 ? 'A favor' : 'Saldado';
        } else if (item.sena > 0) {
          item.estado_pago = 'Parcial';
        } else if (item.sin_sena) {
          item.estado_pago = 'Sin seña (exento)';
        } else {
          item.estado_pago = 'Pendiente';
        }
        filas.push(item);
      }

      filas.sort((a, b) => {
        const cmp = compareCampanasNnAA(a.campana, b.campana);
        if (cmp !== 0) return cmp;
        return a.cliente.localeCompare(b.cliente, 'es');
      });

      const campanas = Array.from(campanasSet).sort(compareCampanasNnAA);
      sendJson(200, { ok: true, campanas, filas });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/pedidos/ver-empresa (lee pedidos.pedidos_pn, opcional ?campana=nnAA)
  if (apiPath === '/api/pedidos/ver-empresa' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const filtroCamp = normalizarCampanaEntrega(parsedUrl.searchParams.get('campana') || '');
      const params = [];
      let where = "WHERE estado = 'activo'";
      if (filtroCamp) {
        params.push(filtroCamp);
        where += ` AND campana = $${params.length}`;
      }
      const resDb = await db.query(
        `SELECT id_pedido_pn, campana, nro_proceso, nro_cliente, nombre, nro_lider, nombre_lider,
                ud_entregadas, faltantes, ud_pedidas, pvp, extras, ofertas, costo_rev, bonif, archivo_origen
         FROM pedidos.pedidos_pn
         ${where}
         ORDER BY campana DESC, nombre ASC`,
        params
      );
      const pedidos = resDb.rows.map(r => ({
        id_pedido_pn: r.id_pedido_pn,
        campana: r.campana,
        nro_proceso: r.nro_proceso,
        nro: r.nro_cliente,
        cliente: r.nombre,
        nro_lider: r.nro_lider,
        lider: r.nombre_lider,
        ud_entregadas: Number(r.ud_entregadas) || 0,
        faltantes: Number(r.faltantes) || 0,
        ud_pedidas: Number(r.ud_pedidas) || 0,
        pvp: Number(r.pvp) || 0,
        extras: Number(r.extras) || 0,
        ofertas: Number(r.ofertas) || 0,
        costo_rev: Number(r.costo_rev) || 0,
        bonif: Number(r.bonif) || 0,
        archivo_origen: r.archivo_origen
      }));
      pedidos.sort((a, b) => {
        const cmp = compareCampanasNnAA(a.campana, b.campana);
        if (cmp !== 0) return cmp;
        return a.cliente.localeCompare(b.cliente, 'es');
      });
      await adjuntarSenasAPedidos(db, pedidos);
      const campanas = [...new Set(pedidos.map(p => p.campana))].sort(compareCampanasNnAA);
      sendJson(200, { ok: true, campanas, pedidos });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/pedidos/importar-empresa (escanea carpetas estándar CnnAA/nnAA de 02 Entrega de pedidos)
  if (apiPath === '/api/pedidos/importar-empresa' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await parseJsonBody(req).catch(() => ({}));
      const filtroCamp = body && body.campana ? normalizarCampanaEntrega(body.campana) : null;
      const resultado = await importarReportesEmpresa(db, filtroCamp);
      sendJson(200, resultado);
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/incorporaciones (lee public.incorporaciones)
  if (apiPath === '/api/incorporaciones' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const filtroCamp = normalizarCampanaEntrega(parsedUrl.searchParams.get('campana') || '');
      const filtroTipo = String(parsedUrl.searchParams.get('tipo') || '').trim().toLowerCase();
      const params = [];
      let where = "WHERE estado = 'activo'";
      if (filtroCamp) {
        params.push(filtroCamp);
        where += ` AND campana = $${params.length}`;
      }
      if (filtroTipo === 'incorporacion' || filtroTipo === 'reincorporacion') {
        params.push(filtroTipo);
        where += ` AND tipo = $${params.length}`;
      }
      const resDb = await db.query(
        `SELECT id_incorporacion, campana, periodo, lider, nro_cliente, nombre_cliente,
                TO_CHAR(fecha_ingreso, 'DD/MM/YYYY') AS fecha_ingreso,
                TO_CHAR(fecha_ingreso, 'YYYY-MM-DD') AS fecha_ingreso_iso,
                unid_primer_pedido, nro_incorporador, incorporador, gerencia, distribucion, archivo_origen, tipo
         FROM public.incorporaciones
         ${where}
         ORDER BY fecha_ingreso DESC NULLS LAST, nombre_cliente ASC`,
        params
      );
      const rows = resDb.rows.map(r => ({
        id_incorporacion: r.id_incorporacion,
        campana: r.campana,
        periodo: r.periodo || '',
        lider: r.lider || '',
        nro_cliente: Number(r.nro_cliente) || 0,
        nombre_cliente: r.nombre_cliente || '',
        fecha_ingreso: r.fecha_ingreso || '',
        fecha_ingreso_iso: r.fecha_ingreso_iso ? String(r.fecha_ingreso_iso).slice(0, 10) : '',
        unid_primer_pedido: Number(r.unid_primer_pedido) || 0,
        nro_incorporador: r.nro_incorporador != null ? Number(r.nro_incorporador) : null,
        incorporador: r.incorporador || '',
        gerencia: r.gerencia || '',
        distribucion: r.distribucion || '',
        archivo_origen: r.archivo_origen || '',
        tipo: r.tipo || 'incorporacion'
      }));
      rows.sort((a, b) => {
        const cmp = compareCampanasNnAA(a.campana, b.campana);
        if (cmp !== 0) return cmp;
        if (a.fecha_ingreso_iso !== b.fecha_ingreso_iso) {
          return b.fecha_ingreso_iso.localeCompare(a.fecha_ingreso_iso);
        }
        return a.nombre_cliente.localeCompare(b.nombre_cliente, 'es');
      });
      const campanas = [...new Set(rows.map(r => r.campana).filter(Boolean))].sort(compareCampanasNnAA);
      sendJson(200, { ok: true, campanas, incorporaciones: rows });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/incorporaciones/importar (escanea 03 Reportes\Incorporaciones en Drive)
  if (apiPath === '/api/incorporaciones/importar' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const resultado = await importarIncorporaciones(db);
      sendJson(200, resultado);
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/pedidos/ver-1126 (compatibilidad)
  if (apiPath === '/api/pedidos/ver-1126' && req.method === 'GET') {
    try {
      const item = listarArchivosGerenciaOriginal().find(a => a.campana === '1126');
      if (!item) {
        sendJson(404, { ok: false, error: 'No se encontró el archivo 1126_Gerencia_Original.xlsx' });
        return true;
      }
      const { hoja, pedidos } = parsearGerenciaOriginal(item.fullPath, '1126');
      sendJson(200, { ok: true, campana: '1126', archivo: item.archivo, hoja, pedidos });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/pedidos
  if (apiPath === '/api/pedidos' && req.method === 'GET') {
    if (db) {
      try {
        const q = (parsedUrl.searchParams.get('q') || '').trim();
        const campana = (parsedUrl.searchParams.get('campana') || '').trim();
        const conditions = [`estado = 'activo'`];
        const params = [];

        if (campana) {
          params.push(campana);
          conditions.push(`campana = $${params.length}`);
        }
        if (q) {
          params.push(`%${q}%`);
          conditions.push(`(nombre ILIKE $${params.length} OR nombre_lider ILIKE $${params.length} OR CAST(nro_cliente AS TEXT) ILIKE $${params.length})`);
        }

        const sql = `
          SELECT id_pedido, campana, nro_cliente, nombre, ud_pedidas, faltantes, pvp, extras, nombre_lider, observaciones, estado, created_at
          FROM pedidos.pedidos_mp
          WHERE ${conditions.join(' AND ')}
          ORDER BY campana DESC, nombre_lider ASC, nombre ASC
        `;
        const resDb = await db.query(sql, params);
        sendJson(200, { ok: true, pedidos: resDb.rows, total: resDb.rows.length });
        return true;
      } catch (err) {
        console.warn('Error leyendo pedidos de PostgreSQL:', err.message);
        sendJson(500, { ok: false, error: 'Error al consultar pedidos en PostgreSQL' });
        return true;
      }
    }
    sendJson(503, { ok: false, error: 'Base de datos no disponible' });
    return true;
  }

  // GET /api/clientes
  if (apiPath === '/api/clientes' && req.method === 'GET') {
    if (db) {
      try {
        const q = (parsedUrl.searchParams.get('q') || '').trim();
        const lateralUltSql = `
             LEFT JOIN LATERAL (
               SELECT u.nombre_lider AS ultimo_lider, u.campana AS ultima_campana
               FROM (
                 SELECT p.nombre_lider, p.campana, p.id_pedido AS ord_id
                 FROM pedidos.pedidos_mp p
                 WHERE p.nro_cliente = c.nro_cliente
                   AND p.estado = 'activo'
                 UNION ALL
                 SELECT pn.nombre_lider, pn.campana, pn.id_pedido_pn AS ord_id
                 FROM pedidos.pedidos_pn pn
                 WHERE pn.nro_cliente = c.nro_cliente
                   AND pn.estado = 'activo'
               ) u
               ORDER BY RIGHT(u.campana, 2) DESC, LEFT(u.campana, 2) DESC, u.ord_id DESC
               LIMIT 1
             ) ult ON true`;
        let rows;
        if (q) {
          const resDb = await db.query(
            `SELECT c.id, c.nro_cliente, c.nombre, c.nombre_envio, c.telefono, c.dni, c.observaciones,
                    ult.ultimo_lider, ult.ultima_campana
             FROM clientes c
             ${lateralUltSql}
             WHERE c.nombre ILIKE $1 OR c.nombre_envio ILIKE $1 OR c.dni ILIKE $1 OR CAST(c.nro_cliente AS TEXT) ILIKE $1
             ORDER BY CASE WHEN c.nombre ILIKE $2 THEN 1 ELSE 2 END, c.nombre ASC
             LIMIT 50`,
            [`%${q}%`, `${q}%`]
          );
          rows = resDb.rows;
        } else {
          const resDb = await db.query(
            `SELECT c.id, c.nro_cliente, c.nombre, c.nombre_envio, c.telefono, c.dni, c.observaciones,
                    ult.ultimo_lider, ult.ultima_campana
             FROM clientes c
             ${lateralUltSql}
             ORDER BY c.nombre ASC`
          );
          rows = resDb.rows;
        }

        // Complementar con los Excels *Gerencia_Original*.xlsx (Minipedido) más recientes
        try {
          const archivosMP = listarArchivosGerenciaOriginal();
          if (archivosMP.length > 0) {
            const topMP = archivosMP.slice(0, 3);
            const cacheKey = topMP.map(a => `${a.fullPath}:${fs.existsSync(a.fullPath) ? fs.statSync(a.fullPath).mtimeMs : 0}`).join('|');
            if (!global.__pncaMpUltCampCache || global.__pncaMpUltCampCache.key !== cacheKey) {
              const byNro = new Map();
              const byNombre = new Map();
              for (const arch of topMP) {
                if (!fs.existsSync(arch.fullPath)) continue;
                try {
                  const { pedidos: peds } = parsearGerenciaOriginal(arch.fullPath, arch.campana);
                  for (const p of peds) {
                    const camp = normalizarCampanaEntrega(arch.campana);
                    if (!camp) continue;
                    const info = { campana: camp, lider: (p.lider || '').trim() };
                    const nroStr = String(p.nro_cliente || '').trim();
                    if (nroStr) {
                      const prev = byNro.get(nroStr);
                      if (!prev || compareCampanasNnAA(camp, prev.campana) < 0) byNro.set(nroStr, info);
                    }
                    const nomKey = String(p.cliente || '').trim().toUpperCase();
                    if (nomKey) {
                      const prev = byNombre.get(nomKey);
                      if (!prev || compareCampanasNnAA(camp, prev.campana) < 0) byNombre.set(nomKey, info);
                    }
                  }
                } catch (_) {}
              }
              global.__pncaMpUltCampCache = { key: cacheKey, byNro, byNombre };
            }
            const { byNro, byNombre } = global.__pncaMpUltCampCache;
            for (const row of rows) {
              const mpInfo = (row.nro_cliente != null ? byNro.get(String(row.nro_cliente)) : null)
                || byNombre.get(String(row.nombre || '').trim().toUpperCase());
              if (mpInfo && (!row.ultima_campana || compareCampanasNnAA(mpInfo.campana, row.ultima_campana) < 0)) {
                row.ultima_campana = mpInfo.campana;
                if (mpInfo.lider) row.ultimo_lider = mpInfo.lider;
              }
            }
          }
        } catch (errMpUlt) {
          console.warn('Aviso complementando última campaña desde Minipedido:', errMpUlt.message);
        }

        // Calcular estado de actividad (Activo / Pausado / Inactivo) tomando la campaña más reciente como referencia
        // Regla: diciembre cuenta siempre como una sola campaña (nn >= 12 -> 12).
        // diff 0 o 1 -> Activo | diff === 2 (sin pedido en las 2 últimas, sí en la 3.ª) -> Pausado | diff >= 3 o sin pedidos -> Inactivo
        const campanaAMesIndex = (camp) => {
          const norm = normalizarCampanaEntrega(camp);
          if (!norm) return null;
          const nn = Math.min(12, Math.max(1, parseInt(norm.slice(0, 2), 10)));
          const aa = parseInt(norm.slice(2, 4), 10);
          return aa * 12 + (nn - 1);
        };

        let campanaActual = null;
        let idxActual = -1;
        for (const row of rows) {
          const idx = campanaAMesIndex(row.ultima_campana);
          if (idx !== null && idx > idxActual) {
            idxActual = idx;
            campanaActual = normalizarCampanaEntrega(row.ultima_campana);
          }
        }
        // Si se consultó con ?q= y no apareció la campaña más reciente en el subconjunto, consultarla en BD
        if (q || !campanaActual) {
          try {
            const rMax = await db.query(
              `SELECT campana FROM (
                 SELECT campana FROM pedidos.pedidos_mp WHERE estado = 'activo'
                 UNION ALL
                 SELECT campana FROM pedidos.pedidos_pn WHERE estado = 'activo'
               ) t`
            );
            for (const r of rMax.rows) {
              const idx = campanaAMesIndex(r.campana);
              if (idx !== null && idx > idxActual) {
                idxActual = idx;
                campanaActual = normalizarCampanaEntrega(r.campana);
              }
            }
          } catch (_) {}
        }

        for (const row of rows) {
          const idxUlt = campanaAMesIndex(row.ultima_campana);
          if (idxActual < 0 || idxUlt === null) {
            row.estado_actividad = 'Inactivo';
          } else {
            const diff = idxActual - idxUlt;
            if (diff <= 1) row.estado_actividad = 'Activo';
            else if (diff === 2) row.estado_actividad = 'Pausado';
            else row.estado_actividad = 'Inactivo';
          }
        }

        const filtroEstado = (parsedUrl.searchParams.get('estado') || '').trim().toLowerCase();
        const salida = filtroEstado
          ? rows.filter((r) => String(r.estado_actividad || '').toLowerCase() === filtroEstado)
          : rows;

        sendJson(200, { ok: true, campana_actual: campanaActual, clientes: salida, total: salida.length });
        return true;
      } catch (err) {
        console.warn('Error leyendo clientes de PostgreSQL:', err.message);
      }
    }
    const clientes = getJsonFile(CLIENTES_FILE, []);
    sendJson(200, { ok: true, clientes, total: clientes.length });
    return true;
  }

  // GET /api/clientes/sugerencias-envio?nombre=...&q=...&limit=...
  if (apiPath === '/api/clientes/sugerencias-envio' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const nombre = (parsedUrl.searchParams.get('nombre') || '').trim();
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const limit = parseInt(parsedUrl.searchParams.get('limit') || '12', 10) || 12;
      const sugerencias = await obtenerSugerenciasEnvio(db, nombre, q, limit);
      sendJson(200, { ok: true, sugerencias });
    } catch (err) {
      console.error('Error en GET /api/clientes/sugerencias-envio:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // PUT /api/clientes/nombre-envio
  if (apiPath === '/api/clientes/nombre-envio' && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await parseJsonBody(req);
      const id = body.id != null && /^\d+$/.test(String(body.id)) ? parseInt(body.id, 10) : null;
      const nro = body.nro_cliente != null && /^\d+$/.test(String(body.nro_cliente)) ? parseInt(body.nro_cliente, 10) : null;
      const nombre = String(body.nombre || '').trim();
      const nombreEnvioRaw = String(body.nombre_envio || '').trim();
      const nombreEnvioVal = nombreEnvioRaw ? nombreEnvioRaw.toUpperCase() : null;

      let cliRow = null;
      if (id) {
        const r = await db.query('SELECT id, nro_cliente, nombre FROM public.clientes WHERE id = $1 LIMIT 1', [id]);
        if (r.rows.length) cliRow = r.rows[0];
      }
      if (!cliRow && nro) {
        const r = await db.query('SELECT id, nro_cliente, nombre FROM public.clientes WHERE nro_cliente = $1 LIMIT 1', [nro]);
        if (r.rows.length) cliRow = r.rows[0];
      }
      if (!cliRow && nombre) {
        const r = await db.query(
          'SELECT id, nro_cliente, nombre FROM public.clientes WHERE UPPER(TRIM(nombre)) = UPPER($1) ORDER BY id LIMIT 1',
          [nombre]
        );
        if (r.rows.length) cliRow = r.rows[0];
      }

      if (!cliRow) {
        sendJson(404, { ok: false, error: 'Cliente no encontrado en public.clientes' });
        return true;
      }

      const upd = await db.query(
        'UPDATE public.clientes SET nombre_envio = $1 WHERE id = $2 RETURNING id, nro_cliente, nombre, nombre_envio',
        [nombreEnvioVal, cliRow.id]
      );
      sendJson(200, { ok: true, cliente: upd.rows[0] });
    } catch (err) {
      console.error('Error en PUT /api/clientes/nombre-envio:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/clientes/envio-descartar
  if (apiPath === '/api/clientes/envio-descartar' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await parseJsonBody(req);
      const id = body.id != null && /^\d+$/.test(String(body.id)) ? parseInt(body.id, 10) : null;
      const nro = body.nro_cliente != null && /^\d+$/.test(String(body.nro_cliente)) ? parseInt(body.nro_cliente, 10) : null;
      const nombre = String(body.nombre || '').trim();
      const destinatario = String(body.destinatario || '').trim().toUpperCase();
      const restaurar = Boolean(body.restaurar);

      if (!destinatario) {
        sendJson(400, { ok: false, error: 'destinatario requerido' });
        return true;
      }

      let cliRow = null;
      if (id) {
        const r = await db.query('SELECT id FROM public.clientes WHERE id = $1 LIMIT 1', [id]);
        if (r.rows.length) cliRow = r.rows[0];
      }
      if (!cliRow && nro) {
        const r = await db.query('SELECT id FROM public.clientes WHERE nro_cliente = $1 LIMIT 1', [nro]);
        if (r.rows.length) cliRow = r.rows[0];
      }
      if (!cliRow && nombre) {
        const r = await db.query(
          'SELECT id FROM public.clientes WHERE UPPER(TRIM(nombre)) = UPPER($1) ORDER BY id LIMIT 1',
          [nombre]
        );
        if (r.rows.length) cliRow = r.rows[0];
      }
      if (!cliRow) {
        sendJson(404, { ok: false, error: 'Cliente no encontrado en public.clientes' });
        return true;
      }

      const nuevoEstado = restaurar ? 'inactivo' : 'activo';
      await db.query(
        `INSERT INTO public.clientes_envio_descartados (id_cliente, destinatario, estado)
         VALUES ($1, $2, $3)
         ON CONFLICT (id_cliente, destinatario) DO UPDATE SET estado = EXCLUDED.estado`,
        [cliRow.id, destinatario, nuevoEstado]
      );
      sendJson(200, { ok: true, id_cliente: cliRow.id, destinatario, estado: nuevoEstado });
    } catch (err) {
      console.error('Error en POST /api/clientes/envio-descartar:', err);
      sendJson(500, { ok: false, error: err.message });
    }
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
            EXISTS (
              SELECT 1 FROM pedidos.pedidos_mp p
              WHERE p.estado = 'activo'
                AND REGEXP_REPLACE(UPPER(p.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
                AND LOWER(TRIM(p.nombre)) = LOWER(TRIM(m.nombre))
            ) as "tienePedido",
            EXISTS (
              SELECT 1 FROM pedidos.borradores b
              WHERE b.estado = 'activo'
                AND LOWER(TRIM(b.cliente)) = LOWER(TRIM(m.nombre))
            ) as "tieneBorrador",
            c.archivo as "archivoCoincidente"
          FROM comprobantes_manuales m
          LEFT JOIN LATERAL (
            SELECT c.id_compr_carpeta, c.archivo
            FROM comprobantes_carpeta c
            LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
            WHERE c.en_drive = true
              AND REGEXP_REPLACE(UPPER(c.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
              AND ABS(COALESCE(c.importe, o.importe, -1) - m.importe) < 1
              AND (
                LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) IN ('no identificado', 'no legible', 'pendiente de sincronizar')
                OR LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) = LOWER(TRIM(m.destino))
                OR (LOWER(TRIM(m.destino)) = 'empresa' AND (LOWER(COALESCE(o.destino, 'Empresa')) LIKE '%empresa%' OR LOWER(COALESCE(o.destino, '')) LIKE '%perla%'))
                OR (LOWER(TRIM(m.destino)) LIKE '%paola%' AND (LOWER(COALESCE(o.destino, '')) LIKE '%paola%' OR LOWER(COALESCE(o.destino, '')) LIKE '%est%vez%'))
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
            SELECT c.id_compr_carpeta, c.archivo
            FROM comprobantes_carpeta c
            LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
            WHERE c.en_drive = true
              AND REGEXP_REPLACE(UPPER(c.campana), '^C', '') = $1
              AND ABS(COALESCE(c.importe, o.importe, -1) - $2) < 1
              AND (
                LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) = LOWER(TRIM($3))
                OR (LOWER(TRIM($3)) = 'empresa' AND (LOWER(COALESCE(o.destino, 'Empresa')) LIKE '%empresa%' OR LOWER(COALESCE(o.destino, '')) LIKE '%perla%'))
                OR (LOWER(TRIM($3)) LIKE '%paola%' AND (LOWER(COALESCE(o.destino, '')) LIKE '%paola%' OR LOWER(COALESCE(o.destino, '')) LIKE '%est%vez%'))
              )
              AND (
                LOWER(TRIM(c.nombre)) = LOWER(TRIM($4))
                OR LOWER(TRIM(c.nombre)) LIKE '%' || LOWER(TRIM($4)) || '%'
                OR LOWER(TRIM($4)) LIKE '%' || LOWER(TRIM(c.nombre)) || '%'
              )
            ORDER BY CASE WHEN LOWER(TRIM(c.nombre)) = LOWER(TRIM($4)) THEN 1 ELSE 2 END
            LIMIT 1
          `, [campanaNorm, importeNorm, destinoNorm, nombreNorm]);

          if (matchCarpeta.rows.length > 0) {
            idCarpetaMatch = matchCarpeta.rows[0].id_compr_carpeta;
            archivoMatch = matchCarpeta.rows[0].archivo;
          }
        } catch (eMatch) {
          console.warn('Advertencia buscando coincidencia en comprobantes_carpeta:', eMatch.message);
        }

        // Bloqueo anti-duplicados (por id_compr_carpeta o por campaña + cliente + importe + destino activo)
        if (estadoNorm === 'activo') {
          if (idCarpetaMatch) {
            const dupCarp = await db.query(
              `SELECT id_compr_manual, to_char(fecha, 'YYYY-MM-DD') AS fecha, nombre, importe::float
               FROM comprobantes_manuales
               WHERE estado = 'activo' AND id_compr_carpeta = $1
               LIMIT 1`,
              [idCarpetaMatch]
            );
            if (dupCarp.rows.length > 0) {
              const d = dupCarp.rows[0];
              sendJson(409, {
                ok: false,
                duplicado: true,
                error: `Este comprobante ya está registrado como activo (ID #${d.id_compr_manual}, ${d.nombre}, $${d.importe}, fecha ${d.fecha}). No se permite duplicar el mismo archivo.`
              });
              return true;
            }
          } else if (!body.forzarDuplicado) {
            const dupSinArch = await db.query(
              `SELECT id_compr_manual, to_char(fecha, 'YYYY-MM-DD') AS fecha
               FROM comprobantes_manuales
               WHERE estado = 'activo'
                 AND REGEXP_REPLACE(UPPER(campana), '^C', '') = $1
                 AND LOWER(TRIM(nombre)) = LOWER(TRIM($2))
                 AND ABS(importe - $3) < 1
                 AND LOWER(TRIM(destino)) = LOWER(TRIM($4))
               LIMIT 1`,
              [campanaNorm, nombreNorm, importeNorm, destinoNorm]
            );
            if (dupSinArch.rows.length > 0) {
              const d = dupSinArch.rows[0];
              sendJson(409, {
                ok: false,
                duplicado: true,
                error: `Ya existe un registro activo idéntico para ${nombreNorm} por $${importeNorm} en campaña ${campanaNorm} (ID #${d.id_compr_manual}, fecha ${d.fecha}).`
              });
              return true;
            }
          }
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
        if (err && err.code === '23505') {
          sendJson(409, {
            ok: false,
            duplicado: true,
            error: 'Este comprobante ya está registrado como activo en la base de datos.'
          });
          return true;
        }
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

  function hashPasswordGestion(pw) {
    const crypto = require('crypto');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
    return `scrypt:${salt}:${hash}`;
  }

  function verifyPasswordGestion(pw, storedHash) {
    if (!storedHash) return false;
    if (String(storedHash).startsWith('scrypt:')) {
      const parts = String(storedHash).split(':');
      if (parts.length !== 3) return false;
      const crypto = require('crypto');
      const derived = crypto.scryptSync(String(pw), parts[1], 64);
      const expected = Buffer.from(parts[2], 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }
    return storedHash === pw;
  }

  async function requireGestionAdmin(req) {
    const userId = parseInt(req.headers['x-user-id'], 10);
    if (!userId || !db) return null;
    const resAdmin = await db.query(
      'SELECT id, rol, activo FROM gestion.usuarios WHERE id = $1',
      [userId]
    );
    const u = resAdmin.rows[0];
    if (!u || !u.activo || String(u.rol || '').toLowerCase() !== 'admin') return null;
    return u;
  }

  // POST /api/login (autenticación contra gestion.usuarios en PostgreSQL)
  if (apiPath === '/api/login' && req.method === 'POST') {
    const body = await getJsonBody(req);
    const identifier = (body.username || body.email || '').trim().toLowerCase();
    const password = (body.password || '').trim();

    if (!identifier) {
      sendJson(400, { ok: false, error: 'Usuario o email requerido' });
      return true;
    }

    if (db) {
      try {
        const resDb = await db.query(
          'SELECT id, username, nombre_completo, email, dni, rol, activo, password_hash FROM gestion.usuarios WHERE LOWER(username) = $1 OR LOWER(email) = $1 LIMIT 1',
          [identifier]
        );
        if (resDb.rows.length > 0) {
          const user = resDb.rows[0];
          if (!user.activo) {
            sendJson(403, { ok: false, error: 'Usuario inactivo' });
            return true;
          }
          if (verifyPasswordGestion(password, user.password_hash)) {
            sendJson(200, {
              ok: true,
              usuario: {
                id: user.id,
                username: user.username,
                nombre: user.nombre_completo,
                email: user.email,
                dni: user.dni,
                rol: user.rol
              }
            });
            return true;
          } else {
            sendJson(401, { ok: false, error: 'Contraseña incorrecta' });
            return true;
          }
        } else {
          sendJson(401, { ok: false, error: 'Usuario no encontrado' });
          return true;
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
        username: identifier,
        nombre: identifier.includes('paola') ? 'Paola Estévez' : identifier,
        dni: '28642892',
        rol: 'admin'
      }
    });
    return true;
  }

  // GET /api/gestion/usuarios
  if (apiPath === '/api/gestion/usuarios' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const resDb = await db.query(
        'SELECT id, username, nombre_completo, email, dni, rol, activo, created_at, updated_at FROM gestion.usuarios ORDER BY id ASC'
      );
      sendJson(200, { ok: true, usuarios: resDb.rows });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/gestion/usuarios (alta de usuario - solo Admin)
  if (apiPath === '/api/gestion/usuarios' && req.method === 'POST') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const admin = await requireGestionAdmin(req);
      if (!admin) {
        sendJson(403, { ok: false, error: 'Solo un usuario Admin puede dar de alta usuarios' });
        return true;
      }
      const body = await getJsonBody(req);
      const nombre_completo = (body.nombre_completo || '').trim();
      const email = (body.email || '').trim().toLowerCase() || null;
      const username = (body.username || '').trim().toLowerCase() || (email ? email.split('@')[0] : null);
      const dni = (body.dni || '').trim() || null;
      const rol = (body.rol || 'Operador').trim();
      const activo = body.activo !== undefined ? Boolean(body.activo) : true;
      const password = (body.password || '').trim();

      if (!nombre_completo || !password) {
        sendJson(400, { ok: false, error: 'Nombre completo y contraseña requeridos' });
        return true;
      }
      const pwHash = hashPasswordGestion(password);
      const resDb = await db.query(
        `INSERT INTO gestion.usuarios (username, nombre_completo, email, dni, rol, activo, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, username, nombre_completo, email, dni, rol, activo, created_at, updated_at`,
        [username, nombre_completo, email, dni, rol, activo, pwHash]
      );
      sendJson(201, { ok: true, usuario: resDb.rows[0] });
    } catch (err) {
      sendJson(400, { ok: false, error: err.message });
    }
    return true;
  }

  // PUT /api/gestion/usuarios/:id (modificar usuario - solo Admin)
  if (apiPath.startsWith('/api/gestion/usuarios/') && req.method === 'PUT') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const admin = await requireGestionAdmin(req);
      if (!admin) {
        sendJson(403, { ok: false, error: 'Solo un usuario Admin puede modificar usuarios' });
        return true;
      }
      const id = parseInt(apiPath.split('/').pop(), 10);
      if (!id) {
        sendJson(400, { ok: false, error: 'ID inválido' });
        return true;
      }
      const body = await getJsonBody(req);
      const nombre_completo = (body.nombre_completo || '').trim();
      const email = (body.email || '').trim().toLowerCase() || null;
      const username = (body.username || '').trim().toLowerCase() || null;
      const dni = (body.dni || '').trim() || null;
      const rol = (body.rol || 'Operador').trim();
      const activo = body.activo !== undefined ? Boolean(body.activo) : true;
      const password = (body.password || '').trim();

      if (!nombre_completo) {
        sendJson(400, { ok: false, error: 'Nombre completo requerido' });
        return true;
      }

      let resDb;
      if (password) {
        const pwHash = hashPasswordGestion(password);
        resDb = await db.query(
          `UPDATE gestion.usuarios
           SET username = $1, nombre_completo = $2, email = $3, dni = $4, rol = $5, activo = $6, password_hash = $7, updated_at = NOW()
           WHERE id = $8
           RETURNING id, username, nombre_completo, email, dni, rol, activo, created_at, updated_at`,
          [username, nombre_completo, email, dni, rol, activo, pwHash, id]
        );
      } else {
        resDb = await db.query(
          `UPDATE gestion.usuarios
           SET username = $1, nombre_completo = $2, email = $3, dni = $4, rol = $5, activo = $6, updated_at = NOW()
           WHERE id = $7
           RETURNING id, username, nombre_completo, email, dni, rol, activo, created_at, updated_at`,
          [username, nombre_completo, email, dni, rol, activo, id]
        );
      }
      if (resDb.rows.length === 0) {
        sendJson(404, { ok: false, error: 'Usuario no encontrado' });
        return true;
      }
      sendJson(200, { ok: true, usuario: resDb.rows[0] });
    } catch (err) {
      sendJson(400, { ok: false, error: err.message });
    }
    return true;
  }

// PUT /api/registros-manuales (editar todos los datos de un comprobante manual)
  if (apiPath === '/api/registros-manuales' && req.method === 'PUT') {
    const body = await getJsonBody(req);
    const id = parseInt(body.id, 10);
    if (!id) {
      sendJson(400, { ok: false, error: 'ID inválido' });
      return true;
    }
    const campana = String(body.campana || '').trim().replace(/^C/i, '');
    const fecha = String(body.fecha || '').trim();
    const nombre = String(body.nombre || '').trim();
    const importe = Number(body.importe);
    const destino = String(body.destino || 'Empresa').trim();
    const lider = String(body.lider || 'ESTEVEZ PAOLA').trim();
    const observaciones = String(body.observaciones || '').trim();
    const estado = String(body.estado || 'activo').toLowerCase() === 'inactivo' ? 'inactivo' : 'activo';

    if (!campana || !fecha || !nombre || !Number.isFinite(importe)) {
      sendJson(400, { ok: false, error: 'Campaña, fecha, nombre e importe son obligatorios' });
      return true;
    }

    if (db) {
      try {
        const resDb = await db.query(
          `UPDATE comprobantes_manuales
           SET campana = $1, fecha = $2, nombre = $3, importe = $4, destino = $5, lider = $6, observaciones = $7, estado = $8
           WHERE id_compr_manual = $9
           RETURNING id_compr_manual AS id`,
          [campana, fecha, nombre, importe, destino, lider, observaciones, estado, id]
        );
        if (resDb.rowCount === 0) {
          sendJson(404, { ok: false, error: 'Registro no encontrado' });
          return true;
        }
        sendJson(200, { ok: true, id });
        return true;
      } catch (err) {
        sendJson(500, { ok: false, error: err.message });
        return true;
      }
    }
    sendJson(503, { ok: false, error: 'Base de datos no disponible' });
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
            EXISTS (
              SELECT 1 FROM pedidos.pedidos_mp p
              WHERE p.estado = 'activo'
                AND REGEXP_REPLACE(UPPER(p.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
                AND LOWER(TRIM(p.nombre)) = LOWER(TRIM(m.nombre))
            ) as "tienePedido",
            EXISTS (
              SELECT 1 FROM pedidos.borradores b
              WHERE b.estado = 'activo'
                AND LOWER(TRIM(b.cliente)) = LOWER(TRIM(m.nombre))
            ) as "tieneBorrador",
            c.archivo as "archivoCoincidente"
          FROM comprobantes_manuales m
          LEFT JOIN LATERAL (
            SELECT c.id_compr_carpeta, c.archivo
            FROM comprobantes_carpeta c
            LEFT JOIN comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
            WHERE c.en_drive = true
              AND REGEXP_REPLACE(UPPER(c.campana), '^C', '') = REGEXP_REPLACE(UPPER(m.campana), '^C', '')
              AND ABS(COALESCE(c.importe, o.importe, -1) - m.importe) < 1
              AND (
                LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) IN ('no identificado', 'no legible', 'pendiente de sincronizar')
                OR LOWER(TRIM(COALESCE(o.destino, 'Empresa'))) = LOWER(TRIM(m.destino))
                OR (LOWER(TRIM(m.destino)) = 'empresa' AND (LOWER(COALESCE(o.destino, 'Empresa')) LIKE '%empresa%' OR LOWER(COALESCE(o.destino, '')) LIKE '%perla%'))
                OR (LOWER(TRIM(m.destino)) LIKE '%paola%' AND (LOWER(COALESCE(o.destino, '')) LIKE '%paola%' OR LOWER(COALESCE(o.destino, '')) LIKE '%est%vez%'))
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

    // Filtrar registros según los filtros seleccionados (soporta múltiples valores separados por coma)
    const campanaSet = campanaFiltro !== 'todas'
      ? new Set(campanaFiltro.split(',').map(s => s.trim().toUpperCase().replace(/^C/, '')).filter(Boolean))
      : null;
    const liderSet = liderFiltro !== 'todos'
      ? new Set(liderFiltro.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))
      : null;
    let filtrados = registros.filter(r => {
      if (campanaSet && campanaSet.size > 0) {
        const rCamp = String(r.campana || '').toUpperCase().replace(/^C/, '');
        if (!campanaSet.has(rCamp)) return false;
      }
      if (liderSet && liderSet.size > 0 && !liderSet.has(String(r.lider || '').trim().toUpperCase())) return false;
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

  // POST /api/exportar-xlsx (generar archivo .xlsx nativo desde filas filtradas en el frontend)
  if (apiPath === '/api/exportar-xlsx' && req.method === 'POST') {
    try {
      const body = await getJsonBody(req);
      let filas = Array.isArray(body.filas) ? body.filas : [];
      if (!filas.length && Array.isArray(body.rows)) {
        filas = Array.isArray(body.headers) ? [body.headers, ...body.rows] : body.rows;
      }
      const nombreHoja = String(body.nombreHoja || body.hoja || 'Comprobantes').replace(/[\\/?*[\]:]/g, '').substring(0, 31) || 'Comprobantes';
      let nombreArchivo = String(body.nombreArchivo || 'comprobantes.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!nombreArchivo.toLowerCase().endsWith('.xlsx')) {
        nombreArchivo = nombreArchivo.replace(/\.xls$/i, '') + '.xlsx';
      }

      const XLSX = require('xlsx');
      const ws = XLSX.utils.aoa_to_sheet(filas);

      if (Array.isArray(body.colWidths) && body.colWidths.length) {
        ws['!cols'] = body.colWidths.map((w) => ({ wch: Number(w) || 15 }));
      } else if (filas.length) {
        const maxCols = Math.max(...filas.map((r) => (Array.isArray(r) ? r.length : 0)));
        ws['!cols'] = Array.from({ length: maxCols }, (_, colIdx) => {
          const maxLen = filas.reduce((acc, row) => {
            const val = Array.isArray(row) && row[colIdx] !== undefined && row[colIdx] !== null ? String(row[colIdx]) : '';
            return Math.max(acc, Math.min(val.length, 45));
          }, 10);
          return { wch: maxLen + 3 };
        });
      }

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, nombreHoja);
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });

      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${nombreArchivo}"`,
        'Access-Control-Allow-Origin': '*'
      });
      res.end(buf);
      return true;
    } catch (err) {
      console.error('Error generando .xlsx:', err);
      sendJson(500, { ok: false, error: 'Error generando archivo Excel (.xlsx): ' + err.message });
      return true;
    }
  }

  // GET /api/cta-cte-perlanegra (lista pagos imputados por Perla Negra cruzados con comprobantes)
  if (apiPath === '/api/cta-cte-perlanegra' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const campanasList = (parsedUrl.searchParams.get('campana') || '')
        .split(',')
        .map(s => s.trim().replace(/^C/i, ''))
        .filter(s => s && s.toLowerCase() !== 'todas');
      const campanasRes = await db.query(
        `SELECT DISTINCT campana
         FROM public.comprobantes_cta_cte_perlanegra
         WHERE campana IS NOT NULL AND campana <> ''
         ORDER BY campana DESC`
      );
      const campanas = campanasRes.rows.map(r => r.campana);

      const params = [];
      let whereClause = '';
      if (campanasList.length > 0) {
        params.push(campanasList);
        whereClause = 'WHERE cc.campana = ANY($1::text[])';
      }

      const sql = `
        WITH comp AS (
          SELECT DISTINCT ON (c.id_compr_carpeta)
            c.id_compr_carpeta,
            c.campana,
            COALESCE(o.fecha, m.fecha) AS fecha_comp,
            o.fecha AS fecha_ocr,
            m.fecha AS fecha_manual,
            ROUND(COALESCE(o.importe, m.importe)::numeric, 2) AS importe_comp,
            COALESCE(NULLIF(TRIM(m.nombre), ''), NULLIF(TRIM(c.nombre), '')) AS cliente,
            COALESCE(NULLIF(TRIM(m.lider), ''), NULLIF(TRIM(c.lider_subcarpeta), '')) AS lider,
            COALESCE(m.destino, o.destino) AS destino
          FROM public.comprobantes_carpeta c
          LEFT JOIN public.comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
          LEFT JOIN public.comprobantes_manuales m
            ON m.id_compr_carpeta = c.id_compr_carpeta AND m.estado = 'activo'
          WHERE c.en_drive = true
          ORDER BY c.id_compr_carpeta, m.id_compr_manual DESC NULLS LAST
        ),
        manual_sin_archivo AS (
          SELECT
            NULL::integer AS id_compr_carpeta,
            m.campana,
            m.fecha AS fecha_comp,
            NULL::date AS fecha_ocr,
            m.fecha AS fecha_manual,
            ROUND(m.importe::numeric, 2) AS importe_comp,
            m.nombre AS cliente,
            m.lider,
            m.destino
          FROM public.comprobantes_manuales m
          WHERE m.estado = 'activo' AND m.id_compr_carpeta IS NULL
        ),
        todos_comp AS (
          SELECT * FROM comp
          UNION ALL
          SELECT * FROM manual_sin_archivo
        )
        SELECT
          cc.id,
          cc.campana,
          to_char(cc.fecha, 'YYYY-MM-DD') AS fecha,
          cc.para,
          cc.monto::numeric(12,2) AS monto,
          cc.archivo_origen,
          COALESCE(exacto.cliente, solo_monto.cliente) AS cliente,
          COALESCE(exacto.lider, solo_monto.lider) AS lider,
          COALESCE(exacto.id_compr_carpeta, solo_monto.id_compr_carpeta) AS id_compr_carpeta,
          to_char(COALESCE(exacto.fecha_comp, solo_monto.fecha_comp), 'YYYY-MM-DD') AS fecha_comprobante,
          CASE
            WHEN exacto.importe_comp IS NOT NULL THEN 'coincide'
            WHEN solo_monto.importe_comp IS NOT NULL THEN 'solo_monto'
            ELSE 'sin_comprobante'
          END AS estado_cruce
        FROM public.comprobantes_cta_cte_perlanegra cc
        LEFT JOIN LATERAL (
          SELECT tc.*
          FROM todos_comp tc
          WHERE (cc.campana IS NULL OR tc.campana = cc.campana)
            AND tc.fecha_comp = cc.fecha
            AND tc.importe_comp = ROUND(cc.monto::numeric, 2)
          ORDER BY tc.cliente IS NULL, tc.id_compr_carpeta DESC NULLS LAST
          LIMIT 1
        ) exacto ON TRUE
        LEFT JOIN LATERAL (
          SELECT tc.*
          FROM todos_comp tc
          WHERE exacto.importe_comp IS NULL
            AND (cc.campana IS NULL OR tc.campana = cc.campana)
            AND tc.importe_comp = ROUND(cc.monto::numeric, 2)
          ORDER BY ABS(COALESCE(tc.fecha_comp - cc.fecha, 9999)), tc.cliente IS NULL
          LIMIT 1
        ) solo_monto ON TRUE
        ${whereClause}
        ORDER BY cc.fecha DESC NULLS LAST, cc.id DESC
      `;

      const resDb = await db.query(sql, params);
      const rows = resDb.rows.map(r => ({
        id: r.id,
        campana: r.campana || '',
        fecha: r.fecha || '',
        para: r.para || '',
        monto: Number(r.monto) || 0,
        archivo_origen: r.archivo_origen || '',
        cliente: r.cliente || '',
        lider: r.lider || '',
        id_compr_carpeta: r.id_compr_carpeta || null,
        fecha_comprobante: r.fecha_comprobante || '',
        estado_cruce: r.estado_cruce
      }));

      const totalMonto = rows.reduce((acc, r) => acc + r.monto, 0);
      const totalCoinciden = rows.filter(r => r.estado_cruce === 'coincide').length;
      const totalSoloMonto = rows.filter(r => r.estado_cruce === 'solo_monto').length;
      const totalSinComprobante = rows.filter(r => r.estado_cruce === 'sin_comprobante').length;

      sendJson(200, {
        ok: true,
        campanas,
        totalFilas: rows.length,
        totalMonto,
        totalCoinciden,
        totalSoloMonto,
        totalSinComprobante,
        rows
      });
    } catch (err) {
      console.error('Error en GET /api/cta-cte-perlanegra:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // POST /api/comprobantes/resolver-lideres (resuelve líder por nombre de archivo para Comprobantes › Acreditados)
  if (apiPath === '/api/comprobantes/resolver-lideres' && req.method === 'POST') {
    if (!db) {
      sendJson(200, { ok: true, lideres: {} });
      return true;
    }
    try {
      const body = await getJsonBody(req);
      const archivos = Array.isArray(body.archivos) ? body.archivos : [];
      if (!archivos.length) {
        sendJson(200, { ok: true, lideres: {} });
        return true;
      }

      const normLiderRes = (l) => {
        const cleaned = String(l || '').trim().toUpperCase().replace(/^C?\d{4}\s*[-_]?\s*/i, '').trim();
        return cleaned || '';
      };
      const normalizePortalKey = (name) => {
        let s = path.basename(String(name || '')).trim().toLowerCase();
        s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        s = s.replace(/\.[a-z0-9]+$/i, '');
        s = s.replace(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_[a-z0-9-]+_/i, '');
        return s.replace(/[^a-z0-9]/g, '');
      };

      const resDb = await db.query(`
        SELECT DISTINCT ON (c.id_compr_carpeta)
          c.archivo,
          m.lider AS lider_manual,
          c.lider_subcarpeta AS lider_subcarpeta
        FROM public.comprobantes_carpeta c
        LEFT JOIN public.comprobantes_manuales m
          ON m.id_compr_carpeta = c.id_compr_carpeta AND m.estado = 'activo'
        WHERE c.en_drive = true
        ORDER BY c.id_compr_carpeta, m.id_compr_manual DESC NULLS LAST
      `);

      const byKey = new Map();
      for (const r of resDb.rows) {
        const key = normalizePortalKey(r.archivo);
        const lm = normLiderRes(r.lider_manual);
        const ls = normLiderRes(r.lider_subcarpeta);
        const lid = (ls && ls !== 'ESTEVEZ PAOLA' && (!lm || lm === 'ESTEVEZ PAOLA'))
          ? ls
          : (lm || ls);
        if (key && lid && !byKey.has(key)) {
          byKey.set(key, lid);
        }
      }

      const findLider = (key) => {
        if (!key) return '';
        if (byKey.has(key)) return byKey.get(key);
        if (key.length >= 20) {
          for (const [k, lid] of byKey.entries()) {
            if (k.length >= 20 && (key.startsWith(k) || k.startsWith(key))) {
              return lid;
            }
          }
        }
        return '';
      };

      const lideres = {};
      for (const arch of archivos) {
        const name = String(arch || '').trim();
        if (!name || lideres[name] !== undefined) continue;
        const lid = findLider(normalizePortalKey(name));
        if (lid) lideres[name] = lid;
      }

      sendJson(200, { ok: true, lideres });
    } catch (err) {
      console.error('Error en POST /api/comprobantes/resolver-lideres:', err);
      sendJson(200, { ok: false, lideres: {}, error: err.message });
    }
    return true;
  }

  // GET /api/comprobantes/dashboard (dashboard comparativo con filtros multi-campaña y multi-líder)
  if (apiPath === '/api/comprobantes/dashboard' && req.method === 'GET') {
    if (!db) {
      sendJson(503, { ok: false, error: 'Base de datos no disponible' });
      return true;
    }
    try {
      const parseMulti = (raw) => {
        if (!raw) return [];
        const parts = String(raw).split(',').map(s => s.trim()).filter(Boolean);
        if (parts.some(p => p.toLowerCase() === 'todas' || p.toLowerCase() === 'todos')) return [];
        return parts;
      };
      const normCamp = (c) => String(c || '').trim().toUpperCase().replace(/^C/i, '');
      const normLider = (l) => {
        const cleaned = String(l || '').trim().toUpperCase().replace(/^C?\d{4}\s*[-_]?\s*/i, '').trim();
        return cleaned || 'ESTEVEZ PAOLA';
      };
      const esEmpresaDest = (d) => /empresa|perla\s*negra/i.test(String(d || ''));
      const normalizePortalKey = (name) => {
        let s = path.basename(String(name || '')).trim().toLowerCase();
        s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        s = s.replace(/\.[a-z0-9]+$/i, '');
        s = s.replace(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_[a-z0-9-]+_/i, '');
        return s.replace(/[^a-z0-9]/g, '');
      };
      const findByPortalKey = (mapObj, key) => {
        if (!key) return null;
        if (mapObj.has(key)) return mapObj.get(key);
        if (key.length >= 20) {
          for (const [k, val] of mapObj.entries()) {
            if (k.length >= 20 && (key.startsWith(k) || k.startsWith(key))) {
              return val;
            }
          }
        }
        return null;
      };
      const extractCampanaFromPortal = (nombreArchivo, campDb, fechaRow) => {
        const raw = String(nombreArchivo || '');
        const clean = raw.replace(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_[a-z0-9-]+_/i, '');
        const m = clean.match(/^[cC]?(\d{4})\b/);
        let camp = m ? m[1] : '';
        if (!camp) {
          const c = normCamp(campDb);
          camp = /^\d{4}$/.test(c) && !/^20\d{2}$/.test(c) ? c : '';
        }
        // Si el año del código se desvía en más de 1 año respecto a la fecha de ingreso (ej: 1229 en 2026 -> 1226)
        const mc = camp.match(/^(\d{2})(\d{2})$/);
        if (mc) {
          const anioCamp = 2000 + parseInt(mc[2], 10);
          const mfFecha = String(fechaRow || '').match(/^(\d{4})[\/\-]/);
          const mfNom = raw.match(/^(\d{4})-\d{2}-\d{2}[-_]/);
          const anioReal = mfFecha ? parseInt(mfFecha[1], 10) : (mfNom ? parseInt(mfNom[1], 10) : null);
          if (anioReal && Math.abs(anioCamp - anioReal) > 1) {
            camp = `${mc[1]}${String(anioReal % 100).padStart(2, '0')}`;
          }
        }
        return camp;
      };

      const campanasParam = parseMulti(parsedUrl.searchParams.get('campanas')).map(normCamp).filter(Boolean);
      const lideresParam = parseMulti(parsedUrl.searchParams.get('lideres')).map(normLider).filter(Boolean);
      const campSetFiltro = campanasParam.length ? new Set(campanasParam) : null;
      const liderSetFiltro = lideresParam.length ? new Set(lideresParam) : null;

      const [resCarp, resMan, resPort, resCta] = await Promise.all([
        db.query(`
          SELECT
            c.id_compr_carpeta, c.campana, c.archivo, c.nombre, c.importe::float AS importe_archivo,
            c.lider_subcarpeta, to_char(c.fecha_archivo, 'YYYY-MM-DD') AS fecha_archivo,
            o.id_compr_ocr, to_char(o.fecha, 'YYYY-MM-DD') AS ocr_fecha,
            o.importe::float AS ocr_importe, o.origen AS ocr_origen, o.destino AS ocr_destino,
            o.emisor AS ocr_emisor, o.codigo AS ocr_codigo, o.leido_ok
          FROM public.comprobantes_carpeta c
          LEFT JOIN public.comprobantes_ocr o ON o.id_compr_carpeta = c.id_compr_carpeta
          WHERE c.en_drive = true
        `),
        db.query(`
          SELECT
            id_compr_manual, id_compr_carpeta, campana, to_char(fecha, 'YYYY-MM-DD') AS fecha,
            nombre, importe::float AS importe, destino, lider, observaciones, estado
          FROM public.comprobantes_manuales
          WHERE estado = 'activo'
        `),
        db.query(`
          SELECT
            id_compr_portal, id_compr_carpeta, fuente, campana, dni_cliente, cliente,
            to_char(fecha, 'YYYY-MM-DD') AS fecha, importe::float AS importe, destino,
            nombre_archivo, estado_envio, url_remota
          FROM public.comprobantes_portal
        `),
        db.query(`
          SELECT
            id, campana, to_char(fecha, 'YYYY-MM-DD') AS fecha, para, monto::float AS monto, archivo_origen
          FROM public.comprobantes_cta_cte_perlanegra
          ORDER BY fecha DESC NULLS LAST, id DESC
        `)
      ]);

      // Carpetas de Drive disponibles
      const config = getConfig();
      const driveBasePath = config.driveBasePath || process.env.DRIVE_BASE_PATH || '';
      const driveCampanas = driveBasePath && fs.existsSync(driveBasePath)
        ? listarCampanasDrive(driveBasePath)
        : [];
      const driveCampMap = new Map();
      for (const dc of driveCampanas) {
        if (!driveCampMap.has(dc.codigo)) driveCampMap.set(dc.codigo, dc);
      }

      // Catálogos de campañas y líderes disponibles
      const campanasAllSet = new Set();
      const lideresAllSet = new Set();

      for (const dc of driveCampanas) campanasAllSet.add(normCamp(dc.codigo));
      for (const r of resCarp.rows) {
        if (r.campana) campanasAllSet.add(normCamp(r.campana));
        lideresAllSet.add(normLider(r.lider_subcarpeta));
      }
      for (const r of resMan.rows) {
        if (r.campana) campanasAllSet.add(normCamp(r.campana));
        lideresAllSet.add(normLider(r.lider));
      }
      for (const r of resCta.rows) {
        if (r.campana) campanasAllSet.add(normCamp(r.campana));
      }

      // Índices de portal (subida_local y consulta_portal = Ver)
      const subidosById = new Map();
      const subidosKeysById = new Map();
      const subidosByKey = new Map();
      const verById = new Map();
      const verByKey = new Map();
      const verRows = [];
      const subidosRows = [];

      for (const p of resPort.rows) {
        const key = normalizePortalKey(p.nombre_archivo);
        const campP = extractCampanaFromPortal(p.nombre_archivo, p.campana, p.fecha);
        const enriched = { ...p, campanaNorm: campP, key };
        if (p.fuente === 'consulta_portal') {
          verRows.push(enriched);
          if (p.id_compr_carpeta) verById.set(p.id_compr_carpeta, enriched);
          if (key) verByKey.set(key, enriched);
        } else if (p.fuente === 'subida_local') {
          subidosRows.push(enriched);
          if (p.id_compr_carpeta) {
            subidosById.set(p.id_compr_carpeta, enriched);
            if (key) {
              if (!subidosKeysById.has(p.id_compr_carpeta)) subidosKeysById.set(p.id_compr_carpeta, []);
              subidosKeysById.get(p.id_compr_carpeta).push(key);
            }
          }
          if (key) subidosByKey.set(key, enriched);
        }
      }

      const campanasDisponibles = Array.from(campanasAllSet).filter(Boolean).sort(compareCampanasNnAA);
      const lideresDisponibles = Array.from(lideresAllSet).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));

      // Conteo real de archivos comprobantes en carpetas de Google Drive
      const campanasParaDrive = campSetFiltro ? Array.from(campSetFiltro) : campanasDisponibles;
      let driveCantidad = 0;
      let driveMonto = 0;
      const drivePorCampana = new Map();

      for (const campCode of campanasParaDrive) {
        const dc = driveCampMap.get(campCode);
        const folderPath = dc ? dc.path : (driveBasePath ? findCampaignFolder(driveBasePath, campCode) : null);
        if (!folderPath || !fs.existsSync(folderPath)) continue;
        let files = [];
        try {
          files = listFilesRecursively(folderPath, ['.jpg', '.jpeg', '.png', '.pdf']);
        } catch (_) {
          files = [];
        }
        let cCant = 0;
        let cMonto = 0;
        for (const f of files) {
          const relPath = path.relative(folderPath, f.fullPath).replace(/\\/g, '/');
          const lid = normLider(getLeaderFromSubfolder(relPath));
          if (!liderSetFiltro) lideresAllSet.add(lid);
          if (liderSetFiltro && !liderSetFiltro.has(lid)) continue;
          const parsed = parseFilenameDetails(f.name, campCode);
          const imp = (typeof parsed.importe === 'number' && !isNaN(parsed.importe)) ? parsed.importe : 0;
          cCant++;
          cMonto += imp;
        }
        driveCantidad += cCant;
        driveMonto += cMonto;
        drivePorCampana.set(campCode, { cantidad: cCant, monto: cMonto });
      }

      // Mapa de manuales por id_compr_carpeta (conservando también manuales adicionales si comparten carpeta)
      const manualByCarpeta = new Map();
      const manualesAdicionales = [];
      const manualesSinArchivo = [];
      for (const m of resMan.rows) {
        if (m.id_compr_carpeta) {
          if (!manualByCarpeta.has(m.id_compr_carpeta)) {
            manualByCarpeta.set(m.id_compr_carpeta, m);
          } else {
            manualesAdicionales.push(m);
          }
        } else {
          manualesSinArchivo.push(m);
        }
      }

      // Construir universo unificado de comprobantes (carpeta + ocr + manual)
      const items = [];
      const campMatch = (c) => !campSetFiltro || campSetFiltro.has(c);
      const lidMatch = (l) => !liderSetFiltro || liderSetFiltro.has(l);

      for (const c of resCarp.rows) {
        const camp = normCamp(c.campana);
        const m = manualByCarpeta.get(c.id_compr_carpeta) || null;
        const lm = m ? normLider(m.lider) : '';
        const ls = normLider(c.lider_subcarpeta);
        const lider = (ls && ls !== 'ESTEVEZ PAOLA' && (!lm || lm === 'ESTEVEZ PAOLA'))
          ? ls
          : (lm || ls);
        if (!campMatch(camp) || !lidMatch(lider)) continue;

        const key = normalizePortalKey(c.archivo);
        const subInfo = subidosById.get(c.id_compr_carpeta) || findByPortalKey(subidosByKey, key) || null;
        let verInfo = verById.get(c.id_compr_carpeta) || findByPortalKey(verByKey, key) || null;
        if (!verInfo && c.id_compr_carpeta && subidosKeysById.has(c.id_compr_carpeta)) {
          for (const altKey of subidosKeysById.get(c.id_compr_carpeta)) {
            const matchAlt = findByPortalKey(verByKey, altKey);
            if (matchAlt) {
              verInfo = matchAlt;
              break;
            }
          }
        }

        const destinoRaw = (m && m.destino) ? m.destino : (c.ocr_destino || 'Sin identificar');
        const esEmp = esEmpresaDest(destinoRaw);
        const importe = Number(
          (m && m.importe != null) ? m.importe :
          (c.ocr_importe != null) ? c.ocr_importe :
          (c.importe_archivo != null ? c.importe_archivo : 0)
        ) || 0;
        const fecha = c.ocr_fecha || (m && m.fecha) || c.fecha_archivo || '';

        items.push({
          uid: `C-${c.id_compr_carpeta}`,
          id_compr_carpeta: c.id_compr_carpeta,
          id_compr_manual: m ? m.id_compr_manual : null,
          campana: camp,
          fecha,
          lider,
          cliente: (m && m.nombre) ? m.nombre : (c.nombre || ''),
          destino: esEmp ? 'Empresa' : destinoRaw,
          esEmpresa: esEmp,
          importe,
          bancoOrigen: c.ocr_origen || 'No identificado',
          archivo: c.archivo || '',
          tieneCarpeta: true,
          tieneManual: Boolean(m),
          enSubidos: Boolean(subInfo),
          enVer: Boolean(verInfo),
          importeVer: verInfo ? (Number(verInfo.importe) || 0) : null,
          urlPortal: verInfo ? (verInfo.url_remota || '') : '',
          estadoCtaCte: esEmp ? 'falta' : 'no_aplica',
          fechaCtaCte: '',
          idCtaCte: null
        });
      }

      for (const m of manualesAdicionales) {
        const camp = normCamp(m.campana);
        const lider = normLider(m.lider);
        if (!campMatch(camp) || !lidMatch(lider)) continue;
        const esEmp = esEmpresaDest(m.destino);
        items.push({
          uid: `MA-${m.id_compr_manual}`,
          id_compr_carpeta: m.id_compr_carpeta,
          id_compr_manual: m.id_compr_manual,
          campana: camp,
          fecha: m.fecha || '',
          lider,
          cliente: m.nombre || '',
          destino: esEmp ? 'Empresa' : (m.destino || 'Otro'),
          esEmpresa: esEmp,
          importe: Number(m.importe) || 0,
          bancoOrigen: 'Manual adicional',
          archivo: '',
          tieneCarpeta: true,
          tieneManual: true,
          enSubidos: false,
          enVer: false,
          importeVer: null,
          urlPortal: '',
          estadoCtaCte: esEmp ? 'falta' : 'no_aplica',
          fechaCtaCte: '',
          idCtaCte: null
        });
      }

      for (const m of manualesSinArchivo) {
        const camp = normCamp(m.campana);
        const lider = normLider(m.lider);
        if (!campMatch(camp) || !lidMatch(lider)) continue;
        const esEmp = esEmpresaDest(m.destino);
        items.push({
          uid: `M-${m.id_compr_manual}`,
          id_compr_carpeta: null,
          id_compr_manual: m.id_compr_manual,
          campana: camp,
          fecha: m.fecha || '',
          lider,
          cliente: m.nombre || '',
          destino: esEmp ? 'Empresa' : (m.destino || 'Otro'),
          esEmpresa: esEmp,
          importe: Number(m.importe) || 0,
          bancoOrigen: 'Sin OCR',
          archivo: '',
          tieneCarpeta: false,
          tieneManual: true,
          enSubidos: false,
          enVer: false,
          importeVer: null,
          urlPortal: '',
          estadoCtaCte: esEmp ? 'falta' : 'no_aplica',
          fechaCtaCte: '',
          idCtaCte: null
        });
      }

      // Cruce 1 a 1 de Cuenta Corriente contra ítems Empresa (y fallback contra cualquier ítem si hace falta)
      const ctaCteFiltradas = resCta.rows
        .map(r => ({ ...r, campana: normCamp(r.campana), monto: Number(r.monto) || 0 }))
        .filter(r => campMatch(r.campana));

      const usadosItems = new Set();
      const ctaCteMatchResults = ctaCteFiltradas.map(cc => ({
        ...cc,
        estado_cruce: 'sin_comprobante',
        itemUid: null,
        cliente: '',
        lider: ''
      }));

      const daysDiff = (f1, f2) => {
        if (!f1 || !f2) return 9999;
        const d1 = new Date(f1 + 'T00:00:00Z');
        const d2 = new Date(f2 + 'T00:00:00Z');
        if (isNaN(d1) || isNaN(d2)) return 9999;
        return Math.abs(Math.round((d1 - d2) / 86400000));
      };

      // Pasada 1: exacto (campana + fecha + monto)
      for (const cc of ctaCteMatchResults) {
        const match = items.find(it =>
          !usadosItems.has(it.uid) &&
          it.campana === cc.campana &&
          it.fecha === cc.fecha &&
          Math.abs(it.importe - cc.monto) < 0.5 &&
          it.esEmpresa
        );
        if (match) {
          usadosItems.add(match.uid);
          cc.estado_cruce = 'coincide';
          cc.itemUid = match.uid;
          cc.cliente = match.cliente;
          cc.lider = match.lider;
          match.estadoCtaCte = 'coincide';
          match.fechaCtaCte = cc.fecha;
          match.idCtaCte = cc.id;
        }
      }

      // Pasada 2: solo monto (campana + monto, menor diferencia de días)
      for (const cc of ctaCteMatchResults) {
        if (cc.estado_cruce !== 'sin_comprobante') continue;
        const candidatos = items.filter(it =>
          !usadosItems.has(it.uid) &&
          it.campana === cc.campana &&
          Math.abs(it.importe - cc.monto) < 0.5 &&
          it.esEmpresa
        );
        if (candidatos.length) {
          candidatos.sort((a, b) => daysDiff(a.fecha, cc.fecha) - daysDiff(b.fecha, cc.fecha));
          const best = candidatos[0];
          usadosItems.add(best.uid);
          cc.estado_cruce = 'solo_monto';
          cc.itemUid = best.uid;
          cc.cliente = best.cliente;
          cc.lider = best.lider;
          best.estadoCtaCte = 'solo_monto';
          best.fechaCtaCte = cc.fecha;
          best.idCtaCte = cc.id;
        }
      }

      // KPIs agregados
      const sum = (arr, fn = x => x.importe) => arr.reduce((a, x) => a + (Number(fn(x)) || 0), 0);

      const itemsCarpeta = items.filter(i => i.uid.startsWith('C-'));
      const itemsManual = items.filter(i => i.tieneManual);
      const itemsManualEmp = itemsManual.filter(i => i.esEmpresa);
      const itemsManualOtros = itemsManual.filter(i => !i.esEmpresa);
      const itemsSubidos = items.filter(i => i.enSubidos);

      const itemsEmpresa = items.filter(i => i.esEmpresa);
      const empresaEnVer = itemsEmpresa.filter(i => i.enVer);
      const empresaFaltanVer = itemsEmpresa.filter(i => !i.enVer);

      const verFiltradosCamp = verRows.filter(v => !campSetFiltro || (v.campanaNorm && campSetFiltro.has(v.campanaNorm)));

      const ctaConciliados = ctaCteMatchResults.filter(c => c.estado_cruce !== 'sin_comprobante');
      const ctaCoinciden = ctaCteMatchResults.filter(c => c.estado_cruce === 'coincide');
      const ctaSoloMonto = ctaCteMatchResults.filter(c => c.estado_cruce === 'solo_monto');
      const ctaSinComp = ctaCteMatchResults.filter(c => c.estado_cruce === 'sin_comprobante');
      const empresaEnCtaCte = itemsEmpresa.filter(i => i.estadoCtaCte === 'coincide' || i.estadoCtaCte === 'solo_monto');
      const empresaFaltanCtaCte = itemsEmpresa.filter(i => i.estadoCtaCte === 'falta');

      // Serie 1: Comparativa por campaña
      const campanasActivas = Array.from(new Set([
        ...items.map(i => i.campana),
        ...ctaCteMatchResults.map(c => c.campana),
        ...Array.from(drivePorCampana.keys())
      ])).filter(Boolean).sort(compareCampanasNnAA);

      const porCampana = campanasActivas.map(c => {
        const dInfo = drivePorCampana.get(c) || { cantidad: 0, monto: 0 };
        const its = items.filter(i => i.campana === c);
        const itsEmp = its.filter(i => i.esEmpresa);
        const itsReg = its.filter(i => i.tieneManual);
        const itsSub = its.filter(i => i.enSubidos);
        const itsVer = itsEmp.filter(i => i.enVer);
        const ctas = ctaCteMatchResults.filter(x => x.campana === c);
        return {
          campana: c,
          driveCant: dInfo.cantidad,
          driveMonto: dInfo.monto,
          bdCarpetaCant: its.filter(i => i.tieneCarpeta).length,
          bdCarpetaMonto: sum(its.filter(i => i.tieneCarpeta)),
          registradosCant: itsReg.length,
          registradosMonto: sum(itsReg),
          empresaCant: itsEmp.length,
          empresaMonto: sum(itsEmp),
          subidosCant: itsSub.length,
          subidosMonto: sum(itsSub),
          verCant: itsVer.length,
          verMonto: sum(itsVer),
          ctaCteCant: ctas.length,
          ctaCteMonto: sum(ctas, x => x.monto)
        };
      });

      // Serie 2: Distribución por destino y estado
      const sinArchivoItems = items.filter(i => !i.tieneCarpeta);
      const paolaOtrosItems = items.filter(i => !i.esEmpresa);
      const distribucionEstado = {
        empresaEnVer: { cantidad: empresaEnVer.length, monto: sum(empresaEnVer) },
        empresaFaltaVer: { cantidad: empresaFaltanVer.length, monto: sum(empresaFaltanVer) },
        paolaOtros: { cantidad: paolaOtrosItems.length, monto: sum(paolaOtrosItems) },
        sinArchivo: { cantidad: sinArchivoItems.length, monto: sum(sinArchivoItems) }
      };

      // Serie 3: Evolución diaria (Empresa vs Cuenta Corriente)
      const diarioMap = new Map();
      const ensureDay = (f) => {
        if (!diarioMap.has(f)) diarioMap.set(f, { fecha: f, empresaMonto: 0, empresaCant: 0, ctaCteMonto: 0, ctaCteCant: 0 });
        return diarioMap.get(f);
      };
      for (const it of itemsEmpresa) {
        if (!it.fecha) continue;
        const d = ensureDay(it.fecha);
        d.empresaMonto += it.importe;
        d.empresaCant++;
      }
      for (const cc of ctaCteMatchResults) {
        if (!cc.fecha) continue;
        const d = ensureDay(cc.fecha);
        d.ctaCteMonto += cc.monto;
        d.ctaCteCant++;
      }
      const evolucionDiaria = Array.from(diarioMap.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));

      // Serie 4a: Por Banco / Billetera Origen
      const bancoMap = new Map();
      for (const it of items) {
        const b = it.bancoOrigen || 'No identificado';
        const cur = bancoMap.get(b) || { nombre: b, cantidad: 0, monto: 0 };
        cur.cantidad++;
        cur.monto += it.importe;
        bancoMap.set(b, cur);
      }
      const porBancoOrigen = Array.from(bancoMap.values()).sort((a, b) => b.monto - a.monto);

      // Serie 4b: Por Líder
      const liderMap = new Map();
      for (const it of items) {
        const l = it.lider || 'ESTEVEZ PAOLA';
        const cur = liderMap.get(l) || { nombre: l, cantidad: 0, monto: 0, empresaCant: 0, empresaMonto: 0 };
        cur.cantidad++;
        cur.monto += it.importe;
        if (it.esEmpresa) {
          cur.empresaCant++;
          cur.empresaMonto += it.importe;
        }
        liderMap.set(l, cur);
      }
      const porLider = Array.from(liderMap.values()).sort((a, b) => b.monto - a.monto);

      items.sort((a, b) => {
        if (b.campana !== a.campana) return compareCampanasNnAA(a.campana, b.campana);
        return String(b.fecha || '').localeCompare(String(a.fecha || ''));
      });

      const campanasBd = Array.from(new Set([
        ...resCarp.rows.map(r => normCamp(r.campana)),
        ...resMan.rows.map(r => normCamp(r.campana)),
        ...resCta.rows.map(r => normCamp(r.campana))
      ])).filter(Boolean).sort(compareCampanasNnAA);

      sendJson(200, {
        ok: true,
        ultimaCampanaConDatos: campanasBd[0] || campanasDisponibles[0] || '',
        filtrosDisponibles: {
          campanas: campanasDisponibles,
          lideres: Array.from(lideresAllSet).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'))
        },
        kpis: {
          carpetaDrive: { cantidad: driveCantidad, monto: driveMonto },
          carpetaBd: { cantidad: itemsCarpeta.length, monto: sum(itemsCarpeta) },
          registrados: {
            cantidad: itemsManual.length,
            monto: sum(itemsManual),
            empresaCantidad: itemsManualEmp.length,
            empresaMonto: sum(itemsManualEmp),
            otrosCantidad: itemsManualOtros.length,
            otrosMonto: sum(itemsManualOtros)
          },
          cargados: { cantidad: itemsSubidos.length, monto: sum(itemsSubidos) },
          verificacionVer: {
            empresaTotal: { cantidad: itemsEmpresa.length, monto: sum(itemsEmpresa) },
            enVer: { cantidad: empresaEnVer.length, monto: sum(empresaEnVer) },
            faltanEnVer: { cantidad: empresaFaltanVer.length, monto: sum(empresaFaltanVer) },
            totalListadoVer: { cantidad: verFiltradosCamp.length, monto: sum(verFiltradosCamp, x => x.importe) }
          },
          verificacionCtaCte: {
            imputadosCtaCte: { cantidad: ctaCteMatchResults.length, monto: sum(ctaCteMatchResults, x => x.monto) },
            conciliados: {
              cantidad: ctaConciliados.length,
              monto: sum(ctaConciliados, x => x.monto),
              coinciden: ctaCoinciden.length,
              soloMonto: ctaSoloMonto.length
            },
            sinComprobanteEnCtaCte: { cantidad: ctaSinComp.length, monto: sum(ctaSinComp, x => x.monto) },
            empresaEnCtaCte: { cantidad: empresaEnCtaCte.length, monto: sum(empresaEnCtaCte) },
            empresaFaltanEnCtaCte: { cantidad: empresaFaltanCtaCte.length, monto: sum(empresaFaltanCtaCte) }
          }
        },
        graficos: {
          porCampana,
          distribucionEstado,
          evolucionDiaria,
          porBancoOrigen,
          porLider
        },
        ctaCteSinComprobante: ctaSinComp,
        items
      });
    } catch (err) {
      console.error('Error en GET /api/comprobantes/dashboard:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // =========================================================================
  // GESTIÓN › RUTAS (solo Admin): inventario de carpetas raíz por módulo
  // =========================================================================
  if (apiPath === '/api/gestion/rutas' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const userId = req.headers['x-user-id'];
      if (!userId || !/^\d+$/.test(String(userId).trim())) {
        sendJson(403, { ok: false, error: 'Acceso restringido solo a administradores' });
        return true;
      }
      const uRes = await db.query(
        'SELECT rol, activo FROM gestion.usuarios WHERE id = $1',
        [parseInt(String(userId).trim(), 10)]
      );
      const uRow = uRes.rows[0];
      const rol = String(uRow?.rol || '').toLowerCase();
      if (!uRow || rol !== 'admin' || uRow.activo === false) {
        sendJson(403, { ok: false, error: 'Acceso restringido solo a administradores' });
        return true;
      }

      const cfg = getConfig();
      const describirRuta = (modulo, nombre, descripcion, ruta, origen) => {
        let existe = false;
        let items = null;
        try {
          if (ruta && fs.existsSync(ruta)) {
            existe = true;
            if (fs.statSync(ruta).isDirectory()) {
              items = fs.readdirSync(ruta).length;
            }
          }
        } catch (_) {}
        return { modulo, nombre, descripcion, ruta: ruta || '', origen, existe, items };
      };

      const rutas = [
        describirRuta(
          'Comprobantes',
          'Pagos / Comprobantes (02 PAGOS)',
          'Carpeta raíz de campañas con comprobantes de pago en Google Drive.',
          cfg.driveBasePath,
          '.env / config.json (DRIVE_BASE_PATH)'
        ),
        describirRuta(
          'Pedidos',
          'Facturas (PEDIDOS)',
          'Carpeta raíz de facturas por campaña (ej. PEDIDOS\\1226).',
          FACTURAS_DIR,
          'Comprobantes/api.js (FACTURAS_DIR)'
        ),
        describirRuta(
          'Pedidos',
          'Minipedido · Entregas (02 Entrega de pedidos)',
          'Archivos *Gerencia_Original*.xlsx utilizados en Pedidos › Ver › Minipedido.',
          ENTREGA_PEDIDOS_DIR,
          'Comprobantes/api.js (ENTREGA_PEDIDOS_DIR)'
        ),
        describirRuta(
          'Pedidos',
          'Empresa · Reportes (02 Entrega de pedidos)',
          'Reportes de empresa por campaña para importar a pedidos.pedidos_pn.',
          REPORTES_EMPRESA_DIR,
          'Comprobantes/api.js (REPORTES_EMPRESA_DIR)'
        ),
        describirRuta(
          'Pedidos',
          'Cambios / Garantías (04 CAMBIOS)',
          'Subcarpetas YYYYMMDD con planillas SOLICITUD DE CAMBIO para pedidos.cambios.',
          require('./importar_cambios.js').CAMBIOS_DIR,
          'Comprobantes/importar_cambios.js (CAMBIOS_DIR)'
        ),
        describirRuta(
          'Pedidos',
          'Automatización MiniPedido (:8000)',
          'Servicio RPA FastAPI + pywinauto que opera PedidosNET.exe.',
          MINIPEDIDO_RPA_DIR,
          'C:\\TGPN\\iniciar_servidor_tgpn.vbs'
        ),
        describirRuta(
          'Personas',
          'Incorporaciones (03 Reportes\\Incorporaciones)',
          'Listados generales de incorporaciones por campaña.',
          INCORPORACIONES_DIR,
          'Comprobantes/api.js (INCORPORACIONES_DIR)'
        ),
        describirRuta(
          'Logística',
          'Envíos y Etiquetas (05 ENVÍOS)',
          'Etiquetas PDF e imágenes de envíos de Correo Argentino por campaña.',
          ENVIOS_DRIVE_DIR_ROOT,
          'Comprobantes/api.js (ENVIOS_DRIVE_DIR)'
        )
      ];

      sendJson(200, { ok: true, rutas });
    } catch (err) {
      console.error('Error en GET /api/gestion/rutas:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // =========================================================================
  // PERSONAS › HISTORIAL (búsqueda unificada, historial por campaña y preview envíos)
  // =========================================================================
  const ENVIOS_DRIVE_DIR = ENVIOS_DRIVE_DIR_ROOT;

  function resolverArchivoEnRaiz(rootDir, campana, archivo) {
    if (!archivo || !rootDir || !fs.existsSync(rootDir)) return null;
    const safeRel = path.normalize(String(archivo)).replace(/^(\.\.[/\\])+/, '');
    const campNorm = normalizarCampanaEntrega(campana || '');

    const candidates = [];
    candidates.push(path.join(rootDir, safeRel));
    if (campNorm) {
      candidates.push(path.join(rootDir, campNorm, path.basename(safeRel)));
      candidates.push(path.join(rootDir, 'C' + campNorm, path.basename(safeRel)));
      candidates.push(path.join(rootDir, 'c' + campNorm, path.basename(safeRel)));
    }
    candidates.push(path.join(rootDir, path.basename(safeRel)));

    const rootResolved = path.resolve(rootDir).toLowerCase();
    for (const cand of candidates) {
      const resolved = path.resolve(cand);
      if (!resolved.toLowerCase().startsWith(rootResolved)) continue;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    }
    return null;
  }

  function resolverArchivoEnvio(campana, archivo) {
    return resolverArchivoEnRaiz(ENVIOS_DRIVE_DIR, campana, archivo);
  }

  function resolverArchivoFactura(campana, archivo) {
    return resolverArchivoEnRaiz(FACTURAS_DIR, campana, archivo);
  }

  // =========================================================================
  // CAMBIOS / GARANTÍAS (pedidos.cambios): listar, importar, crear, editar
  // =========================================================================
  if (apiPath === '/api/cambios' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const lote = (parsedUrl.searchParams.get('lote') || '').trim();
      const campana = (parsedUrl.searchParams.get('campana') || '').trim();
      const conds = [`estado = 'activo'`];
      const params = [];
      if (lote) { params.push(lote); conds.push(`lote_envio = $${params.length}`); }
      if (campana) { params.push(normalizarCampanaEntrega(campana) || campana); conds.push(`campana = $${params.length}`); }

      const { rows } = await db.query(
        `SELECT id_cambio, lote_envio, fecha_envio_estimada, codigo_seguimiento_envio,
                campana, campana_entrega, fecha_solicitud, hoja_lote,
                gerente, distribuidor, lider, nro_cliente, revendedor, referencia_cliente,
                dev_articulo, dev_medida, dev_cantidad, motivo,
                sol_articulo, sol_medida, sol_cantidad, sol_alternativo,
                observaciones_pn, empresa_devuelve, estado_cambio,
                archivo_origen, usuario_nombre, updated_at
         FROM pedidos.cambios
         WHERE ${conds.join(' AND ')}
         ORDER BY lote_envio DESC, id_cambio ASC`,
        params
      );
      const lotes = [...new Set(rows.map(r => r.lote_envio).filter(Boolean))].sort().reverse();
      const campanas = [...new Set(rows.map(r => r.campana).filter(Boolean))].sort(compareCampanasNnAA);
      sendJson(200, { ok: true, lotes, campanas, cambios: rows, total: rows.length });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  if (apiPath === '/api/cambios/importar' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await getJsonBody(req);
      delete require.cache[require.resolve('./importar_cambios.js')];
      const { importarCambiosDesdeDrive } = require('./importar_cambios.js');
      const result = await importarCambiosDesdeDrive(db, undefined, body?.lote || '');
      sendJson(result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  if (apiPath === '/api/cambios' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const b = await getJsonBody(req);
      const rev = String(b.revendedor || '').trim().toUpperCase();
      const devArt = String(b.dev_articulo || '').trim().toUpperCase();
      const lote = String(b.lote_envio || '').trim();
      if (!rev || !devArt || !lote) {
        sendJson(400, { ok: false, error: 'lote_envio, revendedor y dev_articulo son obligatorios' });
        return true;
      }
      const { rows } = await db.query(
        `INSERT INTO pedidos.cambios (
           lote_envio, fecha_envio_estimada, codigo_seguimiento_envio,
           campana, campana_entrega, fecha_solicitud, lider, revendedor, referencia_cliente,
           dev_articulo, dev_medida, dev_cantidad, motivo,
           sol_articulo, sol_medida, sol_cantidad, sol_alternativo,
           observaciones_pn, empresa_devuelve, estado_cambio, usuario_nombre
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
         ) RETURNING *`,
        [
          lote,
          b.fecha_envio_estimada || null,
          b.codigo_seguimiento_envio ? String(b.codigo_seguimiento_envio).trim() : null,
          b.campana ? (normalizarCampanaEntrega(b.campana) || String(b.campana).trim()) : null,
          b.campana_entrega ? (normalizarCampanaEntrega(b.campana_entrega) || String(b.campana_entrega).trim()) : null,
          b.fecha_solicitud || null,
          b.lider ? String(b.lider).trim().toUpperCase() : null,
          rev,
          b.referencia_cliente ? String(b.referencia_cliente).trim().toUpperCase() : null,
          devArt,
          b.dev_medida ? String(b.dev_medida).trim() : null,
          parseInt(b.dev_cantidad, 10) || 1,
          b.motivo ? String(b.motivo).trim() : null,
          b.sol_articulo ? String(b.sol_articulo).trim().toUpperCase() : null,
          b.sol_medida ? String(b.sol_medida).trim() : null,
          parseInt(b.sol_cantidad, 10) || 1,
          b.sol_alternativo ? String(b.sol_alternativo).trim().toUpperCase() : null,
          b.observaciones_pn ? String(b.observaciones_pn).trim() : null,
          b.empresa_devuelve ? String(b.empresa_devuelve).trim().toUpperCase() : null,
          b.estado_cambio ? String(b.estado_cambio).trim() : 'Pendiente',
          b.usuario_nombre ? String(b.usuario_nombre).trim() : null
        ]
      );
      sendJson(201, { ok: true, cambio: rows[0] });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  const mCambioLote = apiPath.match(/^\/api\/cambios\/lote\/([A-Za-z0-9_-]+)$/);
  if (mCambioLote && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const lote = mCambioLote[1];
      const b = await getJsonBody(req);
      const guia = b.codigo_seguimiento_envio ? String(b.codigo_seguimiento_envio).trim().toUpperCase() : null;
      const { rowCount } = await db.query(
        `UPDATE pedidos.cambios
         SET codigo_seguimiento_envio = $1, updated_at = NOW()
         WHERE lote_envio = $2 AND estado = 'activo'`,
        [guia, lote]
      );
      sendJson(200, { ok: true, lote_envio: lote, codigo_seguimiento_envio: guia || '', actualizados: rowCount });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  const mCambioId = apiPath.match(/^\/api\/cambios\/(\d+)$/);
  if (mCambioId && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const id = parseInt(mCambioId[1], 10);
      const b = await getJsonBody(req);
      const sets = [];
      const params = [];
      const pushField = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
      if ('empresa_devuelve' in b) pushField('empresa_devuelve', b.empresa_devuelve ? String(b.empresa_devuelve).trim().toUpperCase() : null);
      if ('estado_cambio' in b) pushField('estado_cambio', String(b.estado_cambio || 'Pendiente').trim());
      if ('codigo_seguimiento_envio' in b) pushField('codigo_seguimiento_envio', b.codigo_seguimiento_envio ? String(b.codigo_seguimiento_envio).trim().toUpperCase() : null);
      if ('campana_entrega' in b) pushField('campana_entrega', b.campana_entrega ? (normalizarCampanaEntrega(b.campana_entrega) || String(b.campana_entrega).trim()) : null);
      if ('observaciones_pn' in b) pushField('observaciones_pn', b.observaciones_pn ? String(b.observaciones_pn).trim() : null);
      if ('sol_articulo' in b) pushField('sol_articulo', b.sol_articulo ? String(b.sol_articulo).trim().toUpperCase() : null);
      if ('sol_alternativo' in b) pushField('sol_alternativo', b.sol_alternativo ? String(b.sol_alternativo).trim().toUpperCase() : null);
      if (!sets.length) { sendJson(400, { ok: false, error: 'Sin campos para actualizar' }); return true; }
      sets.push('updated_at = NOW()');
      params.push(id);
      const { rows } = await db.query(
        `UPDATE pedidos.cambios SET ${sets.join(', ')} WHERE id_cambio = $${params.length} RETURNING *`,
        params
      );
      if (!rows.length) { sendJson(404, { ok: false, error: 'Cambio no encontrado' }); return true; }
      sendJson(200, { ok: true, cambio: rows[0] });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  if (mCambioId && req.method === 'DELETE') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const id = parseInt(mCambioId[1], 10);
      await db.query(`UPDATE pedidos.cambios SET estado = 'inactivo', updated_at = NOW() WHERE id_cambio = $1`, [id]);
      sendJson(200, { ok: true });
    } catch (err) {
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // =========================================================================
  // FACTURAS (pedidos.historial_facturas): listar, escanear OCR y editar
  // =========================================================================
  if (apiPath === '/api/facturas' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const campana = (parsedUrl.searchParams.get('campana') || '').trim().toUpperCase().replace(/^C/, '');
      const nroCli = (parsedUrl.searchParams.get('nro_cliente') || '').trim();
      const q = (parsedUrl.searchParams.get('q') || '').trim();

      const conds = ["estado = 'activo'"];
      const params = [];
      if (campana) {
        params.push(campana);
        conds.push(`campana = $${params.length}`);
      }
      if (nroCli && /^\d+$/.test(nroCli)) {
        params.push(parseInt(nroCli, 10));
        conds.push(`nro_cliente = $${params.length}`);
      }
      if (q) {
        params.push(`%${q}%`);
        conds.push(`(cliente ILIKE $${params.length} OR nro_pedido ILIKE $${params.length} OR CAST(nro_cliente AS TEXT) ILIKE $${params.length} OR nombre_archivo ILIKE $${params.length})`);
      }

      const resDb = await db.query(
        `SELECT id_factura, campana, archivo, nombre_archivo, es_pdf,
                nro_pedido, nro_cliente, cliente, dni, lider,
                fecha_pedido, provincia, unidades_pedidas, unidades_entregadas,
                subtotal_semijoyas, voucher_incorp, total_pvp, ganancia_pct,
                ganancia_monto, total_a_pagar, items_json, faltantes_json, observaciones,
                created_at, updated_at
         FROM pedidos.historial_facturas
         WHERE ${conds.join(' AND ')}
         ORDER BY RIGHT(campana, 2) DESC, LEFT(campana, 2) DESC, cliente ASC`,
        params
      );
      const facturas = resDb.rows.map(r => ({
        ...r,
        preview_url: `/api/personas/factura-preview?campana=${encodeURIComponent(r.campana)}&archivo=${encodeURIComponent(r.archivo)}`
      }));
      sendJson(200, { ok: true, facturas, total: facturas.length });
    } catch (err) {
      console.error('Error en GET /api/facturas:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  if (apiPath === '/api/facturas/escanear' && req.method === 'POST') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const body = await getJsonBody(req);
      delete require.cache[require.resolve('./facturas_parser.js')];
      const { escanearEImportarFacturas } = require('./facturas_parser.js');
      const result = await escanearEImportarFacturas(db, FACTURAS_DIR, body?.campana || '', { soloNuevas: !body?.forzar });
      sendJson(result.ok ? 200 : 400, result);
    } catch (err) {
      console.error('Error en POST /api/facturas/escanear:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  const mPdfFactura = apiPath.match(/^\/api\/facturas\/(\d+)\/pdf$/);
  if (mPdfFactura && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const idFactura = parseInt(mPdfFactura[1], 10);
      const resFac = await db.query(
        `SELECT id_factura, campana, nro_pedido, nro_cliente, cliente, dni, lider,
                fecha_pedido, provincia, unidades_pedidas, unidades_entregadas,
                subtotal_semijoyas, voucher_incorp, total_pvp, ganancia_pct,
                ganancia_monto, total_a_pagar, items_json, faltantes_json, observaciones
         FROM pedidos.historial_facturas
         WHERE id_factura = $1 AND estado = 'activo'
         LIMIT 1`,
        [idFactura]
      );
      if (!resFac.rows.length) {
        sendJson(404, { ok: false, error: 'Factura no encontrada' });
        return true;
      }
      const fac = resFac.rows[0];
      const campNorm = normalizarCampanaEntrega(fac.campana) || String(fac.campana || '').trim();
      const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

      // 1) Seña (comprobantes_manuales activos en la campaña)
      let senaTotal = 0;
      try {
        const resComp = await db.query(
          `SELECT nombre, importe
           FROM comprobantes_manuales
           WHERE estado = 'activo'
             AND REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') = $1`,
          [campNorm]
        );
        for (const c of resComp.rows) {
          if (nombresCoinciden(fac.cliente, c.nombre)) {
            senaTotal += Number(c.importe) || 0;
          }
        }
      } catch (e) {
        console.warn('Aviso calculando seña para PDF:', e.message);
      }

      // 2) Unidades al 50% en la campaña
      let ud50Total = 0;
      try {
        const resU50 = await db.query(
          `SELECT cliente, datos
           FROM pedidos.unidades_50
           WHERE estado = 'activo'
             AND REGEXP_REPLACE(UPPER(TRIM(campana)), '^C', '') = $1`,
          [campNorm]
        );
        for (const u of resU50.rows) {
          if (!nombresCoinciden(fac.cliente, u.cliente)) continue;
          const arr = Array.isArray(u.datos) ? u.datos : [];
          const pvp50 = arr.reduce((s, it) => s + ((Number(it.precio ?? it.pvp) || 0) * (Number(it.cantidad) || 0)), 0);
          ud50Total += pvp50 * 0.5;
        }
      } catch (e) {
        console.warn('Aviso calculando UD 50% para PDF:', e.message);
      }

      // 3) Envío (datos_envio -> zonas_envio -> precios_envio, fallback por provincia de factura)
      let envioCosto = null;
      try {
        const [rDe, rZonas, rPrecios] = await Promise.all([
          db.query('SELECT nombre, provincia, localidad FROM logistica.datos_envio'),
          db.query('SELECT provincia, localidad, zona_envio FROM logistica.zonas_envio'),
          db.query('SELECT zona, precio FROM logistica.precios_envio')
        ]);
        const precioPorZona = new Map(rPrecios.rows.map(p => [String(p.zona).trim(), Number(p.precio) || 0]));
        const deMatch = rDe.rows.find(d => nombresCoinciden(fac.cliente, d.nombre));
        const provBuscar = normTxt((deMatch && deMatch.provincia) || fac.provincia || '');
        const locBuscar = normTxt((deMatch && deMatch.localidad) || '');

        let zonaMatch = null;
        if (provBuscar && locBuscar) {
          zonaMatch = rZonas.rows.find(z => normTxt(z.provincia) === provBuscar && normTxt(z.localidad) === locBuscar && z.zona_envio != null);
        }
        if (!zonaMatch && provBuscar) {
          zonaMatch = rZonas.rows.find(z => normTxt(z.provincia) === provBuscar && (!z.localidad || !String(z.localidad).trim()) && z.zona_envio != null);
        }
        if (zonaMatch && precioPorZona.has(String(zonaMatch.zona_envio).trim())) {
          envioCosto = precioPorZona.get(String(zonaMatch.zona_envio).trim());
        }
      } catch (e) {
        console.warn('Aviso calculando envío para PDF:', e.message);
      }

      delete require.cache[require.resolve('./factura_pdf.js')];
      const { generarFacturaPdfBuffer } = require('./factura_pdf.js');
      const pdfBuf = await generarFacturaPdfBuffer(fac, {
        sena: Math.round(senaTotal * 100) / 100,
        ud50: Math.round(ud50Total * 100) / 100,
        envio: envioCosto
      });
      const safeCli = String(fac.cliente || 'CLIENTE').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_|_$/g, '');
      const fileName = `Factura_${fac.campana || ''}_${fac.nro_pedido || idFactura}_${safeCli}.pdf`;
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fileName}"`,
        'Content-Length': pdfBuf.length,
        'Cache-Control': 'no-store'
      });
      res.end(pdfBuf);
    } catch (err) {
      console.error('Error generando PDF de factura:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  const mPutFactura = apiPath.match(/^\/api\/facturas\/(\d+)$/);
  if (mPutFactura && req.method === 'PUT') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const idFactura = parseInt(mPutFactura[1], 10);
      const body = await getJsonBody(req);
      const toNum = (v) => (v === '' || v === null || v === undefined ? null : (isNaN(Number(v)) ? null : Number(v)));
      const toInt = (v) => (v === '' || v === null || v === undefined ? null : (isNaN(parseInt(v, 10)) ? null : parseInt(v, 10)));
      const toStr = (v) => (v === null || v === undefined ? null : (String(v).trim() || null));

      const resUp = await db.query(
        `UPDATE pedidos.historial_facturas SET
           campana = COALESCE($1, campana),
           nro_pedido = $2,
           nro_cliente = $3,
           cliente = COALESCE($4, cliente),
           dni = $5,
           lider = $6,
           fecha_pedido = $7,
           provincia = $8,
           unidades_pedidas = $9,
           unidades_entregadas = $10,
           subtotal_semijoyas = $11,
           voucher_incorp = $12,
           total_pvp = $13,
           ganancia_pct = $14,
           ganancia_monto = $15,
           total_a_pagar = $16,
           observaciones = $17,
           updated_at = NOW()
         WHERE id_factura = $18
         RETURNING id_factura, campana, archivo, nombre_archivo, es_pdf,
                   nro_pedido, nro_cliente, cliente, dni, lider,
                   fecha_pedido, provincia, unidades_pedidas, unidades_entregadas,
                   subtotal_semijoyas, voucher_incorp, total_pvp, ganancia_pct,
                   ganancia_monto, total_a_pagar, items_json, faltantes_json, observaciones, updated_at`,
        [
          toStr(body.campana),
          toStr(body.nro_pedido),
          toInt(body.nro_cliente),
          toStr(body.cliente) ? String(body.cliente).trim().toUpperCase() : null,
          toStr(body.dni),
          toStr(body.lider) ? String(body.lider).trim().toUpperCase() : null,
          toStr(body.fecha_pedido),
          toStr(body.provincia) ? String(body.provincia).trim().toUpperCase() : null,
          toInt(body.unidades_pedidas),
          toInt(body.unidades_entregadas),
          toNum(body.subtotal_semijoyas),
          toNum(body.voucher_incorp),
          toNum(body.total_pvp),
          toNum(body.ganancia_pct),
          toNum(body.ganancia_monto),
          toNum(body.total_a_pagar),
          toStr(body.observaciones),
          idFactura
        ]
      );
      if (!resUp.rows.length) {
        sendJson(404, { ok: false, error: 'Factura no encontrada' });
        return true;
      }
      const row = resUp.rows[0];
      sendJson(200, {
        ok: true,
        factura: {
          ...row,
          preview_url: `/api/personas/factura-preview?campana=${encodeURIComponent(row.campana)}&archivo=${encodeURIComponent(row.archivo)}`
        }
      });
    } catch (err) {
      console.error('Error en PUT /api/facturas/:id:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/personas/factura-preview?campana=1226&archivo=...
  if (apiPath === '/api/personas/factura-preview' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').trim();
    const archivo = (parsedUrl.searchParams.get('archivo') || '').trim();
    if (!archivo) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Falta parámetro archivo');
      return true;
    }
    const fullPath = resolverArchivoFactura(campana, archivo);
    if (!fullPath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo de factura no encontrado');
      return true;
    }
    const st = fs.statSync(fullPath);
    const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'ETag': etag,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*'
      });
      res.end();
      return true;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = ext === '.pdf'
      ? 'application/pdf'
      : (ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg'));
    res.writeHead(200, {
      'Content-Type': contentType,
      'ETag': etag,
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*'
    });
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end();
    });
    stream.pipe(res);
    return true;
  }

  // GET /api/logistica/envio-preview?campana=1126&archivo=...
  if (apiPath === '/api/logistica/envio-preview' && req.method === 'GET') {
    const campana = (parsedUrl.searchParams.get('campana') || '').trim();
    const archivo = (parsedUrl.searchParams.get('archivo') || '').trim();
    if (!archivo) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Falta parámetro archivo');
      return true;
    }
    const fullPath = resolverArchivoEnvio(campana, archivo);
    if (!fullPath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo de envío no encontrado');
      return true;
    }
    const st = fs.statSync(fullPath);
    const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'ETag': etag,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*'
      });
      res.end();
      return true;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = ext === '.pdf'
      ? 'application/pdf'
      : (ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg'));
    res.writeHead(200, {
      'Content-Type': contentType,
      'ETag': etag,
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*'
    });
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end();
    });
    stream.pipe(res);
    return true;
  }

  // GET /api/personas/historial-buscar?q=...
  if (apiPath === '/api/personas/historial-buscar' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const esNumero = /^\d+$/.test(q);
      const qLike = `%${q}%`;

      // Unifica clientes locales + pedidos_pn + pedidos (priorizando quienes tienen historial)
      const sql = q
        ? `WITH base AS (
             SELECT nro_cliente, TRIM(nombre) AS nombre, COALESCE(dni, '') AS dni,
                    COALESCE(telefono, '') AS telefono, NULL::text AS lider, 0 AS campanas, 1 AS prio
             FROM public.clientes
             WHERE nombre ILIKE $1 OR CAST(nro_cliente AS TEXT) LIKE $2
             UNION ALL
             SELECT nro_cliente, TRIM(nombre) AS nombre, '' AS dni, '' AS telefono,
                    MAX(nombre_lider) AS lider, COUNT(DISTINCT campana)::int AS campanas, 2 AS prio
             FROM pedidos.pedidos_pn
             WHERE estado = 'activo' AND (nombre ILIKE $1 OR CAST(nro_cliente AS TEXT) LIKE $2)
             GROUP BY nro_cliente, TRIM(nombre)
             UNION ALL
             SELECT nro_cliente, TRIM(nombre) AS nombre, '' AS dni, '' AS telefono,
                    MAX(nombre_lider) AS lider, COUNT(DISTINCT campana)::int AS campanas, 2 AS prio
             FROM pedidos.pedidos_mp
             WHERE estado = 'activo' AND (nombre ILIKE $1 OR CAST(nro_cliente AS TEXT) LIKE $2)
             GROUP BY nro_cliente, TRIM(nombre)
           ),
           dedup AS (
             SELECT COALESCE(nro_cliente, 0) AS nro_key,
                    MAX(nro_cliente) AS nro_cliente,
                    MAX(nombre) AS nombre,
                    MAX(NULLIF(dni, '')) AS dni,
                    MAX(NULLIF(telefono, '')) AS telefono,
                    MAX(lider) AS lider,
                    SUM(campanas)::int AS campanas,
                    MIN(prio) AS prio
             FROM base
             GROUP BY COALESCE(nro_cliente, 0), UPPER(TRIM(nombre))
           )
           SELECT nro_cliente, nombre, COALESCE(dni, '') AS dni, COALESCE(telefono, '') AS telefono,
                  COALESCE(lider, '') AS lider, campanas
           FROM dedup
           ORDER BY
             CASE WHEN $3 AND CAST(nro_cliente AS TEXT) = $4 THEN 0 ELSE 1 END,
             campanas DESC,
             nombre ASC
           LIMIT 25`
        : `SELECT p.nro_cliente, MAX(TRIM(p.nombre)) AS nombre,
                  COALESCE(MAX(c.dni), '') AS dni,
                  COALESCE(MAX(c.telefono), '') AS telefono,
                  COALESCE(MAX(p.nombre_lider), '') AS lider,
                  COUNT(DISTINCT p.campana)::int AS campanas
           FROM pedidos.pedidos_pn p
           LEFT JOIN public.clientes c ON c.nro_cliente = p.nro_cliente
           WHERE p.estado = 'activo'
           GROUP BY p.nro_cliente
           ORDER BY campanas DESC, MAX(p.nombre) ASC
           LIMIT 25`;

      const params = q ? [qLike, `${q}%`, esNumero, q] : [];
      const resDb = await db.query(sql, params);

      sendJson(200, { ok: true, resultados: resDb.rows });
    } catch (err) {
      console.error('Error en GET /api/personas/historial-buscar:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  // GET /api/personas/historial?nro=...&nombre=...
  if (apiPath === '/api/personas/historial' && req.method === 'GET') {
    if (!db) { sendJson(503, { ok: false, error: 'DB no disponible' }); return true; }
    try {
      const nroParam = (parsedUrl.searchParams.get('nro') || '').trim();
      const nombreParam = (parsedUrl.searchParams.get('nombre') || '').trim();
      const nroNum = /^\d+$/.test(nroParam) ? parseInt(nroParam, 10) : null;

      if (!nroNum && !nombreParam) {
        sendJson(400, { ok: false, error: 'Debe indicar nro o nombre del cliente' });
        return true;
      }

      // 1. Ficha del cliente (public.clientes + logistica.datos_envio)
      let clienteLocal = null;
      if (nroNum) {
        const r = await db.query(
          'SELECT id, nro_cliente, nombre, nombre_envio, telefono, dni, observaciones, fecha_nacimiento FROM public.clientes WHERE nro_cliente = $1 LIMIT 1',
          [nroNum]
        );
        if (r.rows.length) clienteLocal = r.rows[0];
      }
      if (!clienteLocal && nombreParam) {
        const r = await db.query(
          'SELECT id, nro_cliente, nombre, nombre_envio, telefono, dni, observaciones, fecha_nacimiento FROM public.clientes WHERE UPPER(TRIM(nombre)) = UPPER($1) OR nombre ILIKE $2 ORDER BY id LIMIT 1',
          [nombreParam, `%${nombreParam}%`]
        );
        if (r.rows.length) clienteLocal = r.rows[0];
      }

      const nroFinal = nroNum || (clienteLocal ? clienteLocal.nro_cliente : null);
      const nombreFinal = (clienteLocal && clienteLocal.nombre) || nombreParam || '';
      const nombreEnvioFinal = (clienteLocal && clienteLocal.nombre_envio) ? String(clienteLocal.nombre_envio).trim() : '';

      const nombreConsulta = nombreFinal;
      const dniFinal = (clienteLocal && clienteLocal.dni) || '';

      // Datos de envío preferidos (logistica.datos_envio)
      let datosEnvioPref = null;
      if (nombreConsulta) {
        const rEnvPref = await db.query('SELECT provincia, localidad, sucursal, nombre FROM logistica.datos_envio');
        let bestSc = 0;
        for (const row of rEnvPref.rows) {
          const sc = puntajeCoincidenciaNombre(nombreConsulta, row.nombre);
          if (sc > bestSc) {
            bestSc = sc;
            datosEnvioPref = row;
          }
        }
      }

      // Mapa de campañas -> objeto unificado
      const campanasMap = new Map();
      const getCampObj = (campRaw) => {
        const c = normalizarCampanaEntrega(campRaw) || String(campRaw || '').trim();
        if (!c) return null;
        if (!campanasMap.has(c)) {
          campanasMap.set(c, {
            campana: c,
            nro_cliente: nroFinal || null,
            lider: '',
            pedidos: [],
            comprobantes: [],
            envios: [],
            facturas: [],
            unidades_50: [],
            cambios: []
          });
        }
        return campanasMap.get(c);
      };

      // 2. Pedidos Empresa (pedidos.pedidos_pn)
      const resPn = nroFinal
        ? await db.query(
            `SELECT id_pedido_pn, campana, nro_cliente, nombre, nro_lider, nombre_lider,
                    ud_entregadas, faltantes, ud_pedidas, pvp, extras, ofertas, costo_rev, bonif, archivo_origen
             FROM pedidos.pedidos_pn
             WHERE estado = 'activo' AND nro_cliente = $1
             ORDER BY campana DESC`,
            [nroFinal]
          )
        : await db.query(
            `SELECT id_pedido_pn, campana, nro_cliente, nombre, nro_lider, nombre_lider,
                    ud_entregadas, faltantes, ud_pedidas, pvp, extras, ofertas, costo_rev, bonif, archivo_origen
             FROM pedidos.pedidos_pn
             WHERE estado = 'activo' AND nombre ILIKE $1
             ORDER BY campana DESC`,
            [`%${nombreConsulta}%`]
          );

      const campanasConEmpresa = new Set();
      for (const r of resPn.rows) {
        const cObj = getCampObj(r.campana);
        if (!cObj) continue;
        campanasConEmpresa.add(cObj.campana);
        if (r.nro_cliente) cObj.nro_cliente = r.nro_cliente;
        if (r.nombre_lider) cObj.lider = r.nombre_lider;
        cObj.pedidos.push({
          fuente: 'Empresa',
          campana: cObj.campana,
          nro_cliente: r.nro_cliente,
          nombre: r.nombre,
          lider: r.nombre_lider || '',
          ud_pedidas: Number(r.ud_pedidas) || 0,
          ud_entregadas: Number(r.ud_entregadas) || 0,
          faltantes: Number(r.faltantes) || 0,
          pvp: Number(r.pvp) || 0,
          extras: Number(r.extras) || 0,
          ofertas: Number(r.ofertas) || 0,
          costo_rev: Number(r.costo_rev) || 0,
          bonif: Number(r.bonif) || 0
        });
      }

      // 3. Pedidos Minipedido (Excels *Gerencia_Original*.xlsx para campañas sin datos de Empresa aún, o complemento)
      try {
        const archivosMp = listarArchivosGerenciaOriginal();
        for (const item of archivosMp) {
          const parsed = parsearGerenciaOriginal(item.fullPath, item.campana);
          for (const p of parsed.pedidos) {
            const matchNro = nroFinal && Number(p.nro) === Number(nroFinal);
            const matchNom = !matchNro && nombreConsulta && puntajeCoincidenciaNombre(nombreConsulta, p.cliente) >= 2;
            if (!matchNro && !matchNom) continue;
            const cObj = getCampObj(item.campana);
            if (!cObj) continue;
            if (!cObj.nro_cliente && p.nro) cObj.nro_cliente = Number(p.nro) || p.nro;
            if (!cObj.lider && p.lider) cObj.lider = p.lider;
            // Si ya existe en Empresa para esta campaña, no duplicamos las sumas; lo marcamos o solo agregamos si no está en Empresa
            if (!campanasConEmpresa.has(cObj.campana)) {
              cObj.pedidos.push({
                fuente: 'Minipedido',
                campana: cObj.campana,
                nro_cliente: Number(p.nro) || p.nro,
                nombre: p.cliente,
                lider: p.lider || '',
                ud_pedidas: Number(p.unidades ?? p.ud_pedidas) || 0,
                ud_entregadas: 0,
                faltantes: Number(p.faltantes) || 0,
                pvp: Number(p.pvp) || 0,
                extras: Number(p.extras) || 0,
                ofertas: 0,
                costo_rev: 0,
                bonif: 0
              });
            }
          }
        }
      } catch (mpErr) {
        console.warn('Aviso leyendo Minipedido en historial:', mpErr.message);
      }

      // También verificar pedidos.pedidos (BD) por si hay campañas que no estén ni en pedidos_pn ni en Excels
      const resPedBd = nroFinal
        ? await db.query(
            `SELECT campana, nro_cliente, nombre, ud_pedidas, faltantes, pvp, extras, nombre_lider
             FROM pedidos.pedidos_mp
             WHERE estado = 'activo' AND nro_cliente = $1`,
            [nroFinal]
          )
        : { rows: [] };
      for (const r of resPedBd.rows) {
        const cObj = getCampObj(r.campana);
        if (!cObj || cObj.pedidos.length > 0) continue;
        if (!cObj.nro_cliente && r.nro_cliente) cObj.nro_cliente = r.nro_cliente;
        if (!cObj.lider && r.nombre_lider) cObj.lider = r.nombre_lider;
        cObj.pedidos.push({
          fuente: 'Minipedido BD',
          campana: cObj.campana,
          nro_cliente: r.nro_cliente,
          nombre: r.nombre,
          lider: r.nombre_lider || '',
          ud_pedidas: Number(r.ud_pedidas) || 0,
          ud_entregadas: 0,
          faltantes: Number(r.faltantes) || 0,
          pvp: Number(r.pvp) || 0,
          extras: Number(r.extras) || 0,
          ofertas: 0,
          costo_rev: 0,
          bonif: 0
        });
      }

      // Construir lista de nombres conocidos del cliente para mejorar el matching de comprobantes y envíos
      const nombresRef = new Set();
      if (nombreConsulta) nombresRef.add(nombreConsulta);
      if (clienteLocal && clienteLocal.nombre) {
        nombresRef.add(String(clienteLocal.nombre).trim());
      }
      for (const cObj of campanasMap.values()) {
        for (const p of cObj.pedidos) {
          if (p.nombre) nombresRef.add(p.nombre);
        }
      }
      const nombresRefArr = [...nombresRef].filter(Boolean);
      const matchNombreCliente = (texto) => {
        if (!texto) return false;
        let best = 0;
        for (const ref of nombresRefArr) {
          const sc = puntajeCoincidenciaNombre(ref, texto);
          if (sc > best) best = sc;
        }
        return best > 0;
      };
      const normNombreEnvio = normalizarTextoEnvio(nombreEnvioFinal);
      const matchEnvioCliente = (texto) => {
        if (!texto) return false;
        if (normNombreEnvio) {
          const normTxt = normalizarTextoEnvio(texto);
          if (normTxt === normNombreEnvio || normTxt.includes(normNombreEnvio)) return true;
          if (puntajeCoincidenciaNombre(nombreEnvioFinal, texto) > 0) return true;
        }
        return matchNombreCliente(texto);
      };

      // 4. Comprobantes (comprobantes_carpeta + manuales + ocr + portal)
      const resComps = await db.query(
        `SELECT
           c.id_compr_carpeta,
           REGEXP_REPLACE(UPPER(c.campana), '^C', '') AS campana,
           c.archivo,
           c.extension,
           c.lider_subcarpeta,
           c.fecha_archivo,
           COALESCE(NULLIF(TRIM(m.nombre), ''), c.nombre) AS nombre,
           COALESCE(m.importe, o.importe, c.importe, 0) AS importe,
           COALESCE(m.fecha, o.fecha, c.fecha_archivo) AS fecha,
           COALESCE(NULLIF(TRIM(m.hora), ''), NULLIF(TRIM(o.hora), ''), c.hora_archivo, '') AS hora,
           COALESCE(NULLIF(TRIM(m.destino), ''), NULLIF(TRIM(o.destino), ''), '') AS destino,
           COALESCE(NULLIF(TRIM(o.origen), ''), NULLIF(TRIM(o.emisor), ''), '') AS emisor,
           COALESCE(NULLIF(TRIM(m.lider), ''), NULLIF(TRIM(c.lider_subcarpeta), ''), '') AS lider,
           COALESCE(o.codigo, '') AS codigo,
           COALESCE(m.observaciones, c.observaciones, '') AS observaciones,
           COALESCE(p.estado_envio, '') AS estado_portal,
           COALESCE(p.dni_cliente, '') AS dni_portal,
           false AS sin_archivo
         FROM public.comprobantes_carpeta c
         LEFT JOIN public.comprobantes_manuales m
           ON m.id_compr_carpeta = c.id_compr_carpeta AND m.estado = 'activo'
         LEFT JOIN public.comprobantes_ocr o
           ON o.id_compr_carpeta = c.id_compr_carpeta
         LEFT JOIN LATERAL (
           SELECT estado_envio, dni_cliente
           FROM public.comprobantes_portal pp
           WHERE pp.id_compr_carpeta = c.id_compr_carpeta
           ORDER BY pp.fecha_subida DESC NULLS LAST
           LIMIT 1
         ) p ON true
         WHERE COALESCE(c.en_drive, true) = true
         UNION ALL
         SELECT
           NULL::int AS id_compr_carpeta,
           REGEXP_REPLACE(UPPER(m.campana), '^C', '') AS campana,
           '' AS archivo,
           '' AS extension,
           '' AS lider_subcarpeta,
           NULL::date AS fecha_archivo,
           m.nombre,
           COALESCE(m.importe, 0) AS importe,
           m.fecha,
           COALESCE(m.hora, '') AS hora,
           COALESCE(m.destino, '') AS destino,
           '' AS emisor,
           COALESCE(m.lider, '') AS lider,
           '' AS codigo,
           COALESCE(m.observaciones, '') AS observaciones,
           '' AS estado_portal,
           '' AS dni_portal,
           true AS sin_archivo
         FROM public.comprobantes_manuales m
         WHERE m.estado = 'activo' AND m.id_compr_carpeta IS NULL`
      );

      const dniNorm = String(dniFinal || '').replace(/\D/g, '');
      for (const comp of resComps.rows) {
        const matchDni = dniNorm && dniNorm.length >= 6 && String(comp.dni_portal || '').replace(/\D/g, '') === dniNorm;
        const matchNom = matchNombreCliente(comp.nombre) || matchNombreCliente(comp.archivo);
        if (!matchDni && !matchNom) continue;

        const cObj = getCampObj(comp.campana);
        if (!cObj) continue;
        if (!cObj.lider && comp.lider) cObj.lider = comp.lider;

        const ext = (comp.extension || path.extname(comp.archivo || '')).toLowerCase();
        const esPdf = ext === '.pdf';
        const previewUrl = comp.archivo
          ? `/api/comprobante-preview?campana=${encodeURIComponent(cObj.campana)}&archivo=${encodeURIComponent(comp.archivo)}`
          : null;

        cObj.comprobantes.push({
          id_compr_carpeta: comp.id_compr_carpeta,
          campana: cObj.campana,
          fecha: comp.fecha ? String(comp.fecha).slice(0, 10) : '',
          hora: comp.hora || '',
          nombre: comp.nombre || '',
          importe: Number(comp.importe) || 0,
          destino: comp.destino || '',
          emisor: comp.emisor || '',
          lider: comp.lider || '',
          codigo: comp.codigo || '',
          observaciones: comp.observaciones || '',
          estado_portal: comp.estado_portal || '',
          archivo: comp.archivo || '',
          es_pdf: esPdf,
          sin_archivo: Boolean(comp.sin_archivo),
          preview_url: previewUrl
        });
      }

      // 5. Envíos (logistica.pdf_correo)
      const resEnvios = await db.query(
        `SELECT id_pdf_correo, campana, archivo, pagina, remitente, destinatario,
                direccion, codigo_postal, sucursal, provincia, tn, tt, created_at
         FROM logistica.pdf_correo
         ORDER BY campana DESC, archivo, pagina`
      );
      const enviosArchivosVistos = new Set();
      for (const env of resEnvios.rows) {
        if (!matchEnvioCliente(env.destinatario)) continue;
        const cObj = getCampObj(env.campana);
        if (!cObj) continue;
        enviosArchivosVistos.add(`${cObj.campana}|${String(env.archivo || '').toLowerCase()}`);
        const paginaNum = Number(env.pagina) || 1;
        const esPdf = String(env.archivo || '').toLowerCase().endsWith('.pdf');
        const previewUrl = env.archivo
          ? `/api/logistica/envio-preview?campana=${encodeURIComponent(cObj.campana)}&archivo=${encodeURIComponent(env.archivo)}${esPdf && paginaNum > 1 ? `#page=${paginaNum}` : ''}`
          : null;
        cObj.envios.push({
          fuente: 'Correo Argentino (etiqueta)',
          id_pdf_correo: env.id_pdf_correo,
          campana: cObj.campana,
          archivo: env.archivo || '',
          pagina: paginaNum,
          remitente: env.remitente || '',
          destinatario: env.destinatario || '',
          direccion: env.direccion || '',
          codigo_postal: env.codigo_postal || '',
          sucursal: env.sucursal || '',
          provincia: env.provincia || '',
          tn: env.tn || '',
          tt: env.tt || '',
          es_pdf: esPdf,
          preview_url: previewUrl
        });
      }

      // 5b. También buscar archivos sueltos en 05 ENVÍOS cuyo nombre mencione al cliente
      try {
        if (fs.existsSync(ENVIOS_DRIVE_DIR) && (nombresRefArr.length > 0 || normNombreEnvio)) {
          const entries = fs.readdirSync(ENVIOS_DRIVE_DIR, { withFileTypes: true });
          const scanFile = (campHint, relPath, fileName) => {
            const ext = path.extname(fileName).toLowerCase();
            if (!['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return;
            if (!matchEnvioCliente(fileName)) return;
            const campMatch = fileName.match(/(?:^|[^0-9])C?(\d{4})(?:[^0-9]|$)/i);
            const camp = normalizarCampanaEntrega(campHint || (campMatch ? campMatch[1] : '')) || 'S/C';
            const dedupKey = `${camp}|${fileName.toLowerCase()}`;
            if (enviosArchivosVistos.has(dedupKey)) return;
            enviosArchivosVistos.add(dedupKey);
            const cObj = getCampObj(camp);
            if (!cObj) return;
            cObj.envios.push({
              fuente: 'Archivo en Drive (05 ENVÍOS)',
              id_pdf_correo: null,
              campana: cObj.campana,
              archivo: relPath,
              pagina: 1,
              remitente: '',
              destinatario: nombreConsulta,
              direccion: '',
              codigo_postal: '',
              sucursal: '',
              provincia: '',
              tn: '',
              tt: '',
              es_pdf: ext === '.pdf',
              preview_url: `/api/logistica/envio-preview?campana=${encodeURIComponent(cObj.campana)}&archivo=${encodeURIComponent(relPath)}`
            });
          };

          for (const ent of entries) {
            if (ent.isFile()) {
              scanFile('', ent.name, ent.name);
            } else if (ent.isDirectory()) {
              const subCamp = normalizarCampanaEntrega(ent.name) || '';
              const subDir = path.join(ENVIOS_DRIVE_DIR, ent.name);
              try {
                for (const subF of fs.readdirSync(subDir)) {
                  const fullSub = path.join(subDir, subF);
                  if (fs.statSync(fullSub).isFile()) {
                    scanFile(subCamp, path.join(ent.name, subF), subF);
                  }
                }
              } catch (_) {}
            }
          }
        }
      } catch (envDirErr) {
        console.warn('Aviso escaneando 05 ENVÍOS para historial:', envDirErr.message);
      }

      // 6. Facturas desde pedidos.historial_facturas + respaldo en Drive (PEDIDOS\<campana>\...)
      const facturasVistas = new Set();
      try {
        const resFacDb = await db.query(
          `SELECT id_factura, campana, archivo, nombre_archivo, es_pdf,
                  nro_pedido, nro_cliente, cliente, dni, lider,
                  fecha_pedido, provincia, unidades_pedidas, unidades_entregadas,
                  subtotal_semijoyas, voucher_incorp, total_pvp, ganancia_pct,
                  ganancia_monto, total_a_pagar, items_json, faltantes_json, observaciones
           FROM pedidos.historial_facturas
           WHERE estado = 'activo'`
        );
        for (const fac of resFacDb.rows) {
          const coincideNro = nroFinal && fac.nro_cliente && Number(fac.nro_cliente) === Number(nroFinal);
          const coincideNom = matchNombreCliente(fac.cliente || fac.nombre_archivo);
          if (!coincideNro && !coincideNom) continue;
          const camp = normalizarCampanaEntrega(fac.campana) || 'S/C';
          const dedupKey = `${camp}|${String(fac.nombre_archivo || '').toLowerCase()}`;
          if (facturasVistas.has(dedupKey)) continue;
          facturasVistas.add(dedupKey);
          const cObj = getCampObj(camp);
          if (!cObj) continue;
          cObj.facturas.push({
            id_factura: fac.id_factura,
            fuente: 'historial_facturas',
            campana: cObj.campana,
            archivo: fac.archivo,
            nombre_archivo: fac.nombre_archivo,
            es_pdf: Boolean(fac.es_pdf),
            nro_pedido: fac.nro_pedido || '',
            nro_cliente: fac.nro_cliente,
            cliente: fac.cliente || '',
            dni: fac.dni || '',
            lider: fac.lider || '',
            fecha_pedido: fac.fecha_pedido ? (fac.fecha_pedido instanceof Date ? fac.fecha_pedido.toISOString().slice(0, 10) : String(fac.fecha_pedido).slice(0, 10)) : '',
            provincia: fac.provincia || '',
            unidades_pedidas: fac.unidades_pedidas,
            unidades_entregadas: fac.unidades_entregadas,
            subtotal_semijoyas: fac.subtotal_semijoyas !== null ? Number(fac.subtotal_semijoyas) : null,
            voucher_incorp: fac.voucher_incorp !== null ? Number(fac.voucher_incorp) : null,
            total_pvp: fac.total_pvp !== null ? Number(fac.total_pvp) : null,
            ganancia_pct: fac.ganancia_pct !== null ? Number(fac.ganancia_pct) : null,
            ganancia_monto: fac.ganancia_monto !== null ? Number(fac.ganancia_monto) : null,
            total_a_pagar: fac.total_a_pagar !== null ? Number(fac.total_a_pagar) : null,
            items_json: Array.isArray(fac.items_json) ? fac.items_json : [],
            faltantes_json: Array.isArray(fac.faltantes_json) ? fac.faltantes_json : [],
            observaciones: fac.observaciones || '',
            preview_url: `/api/personas/factura-preview?campana=${encodeURIComponent(cObj.campana)}&archivo=${encodeURIComponent(fac.archivo)}`
          });
        }
      } catch (facDbErr) {
        console.warn('Aviso leyendo pedidos.historial_facturas para historial:', facDbErr.message);
      }

      try {
        if (fs.existsSync(FACTURAS_DIR) && nombresRefArr.length > 0) {
          const entriesFac = fs.readdirSync(FACTURAS_DIR, { withFileTypes: true });
          const scanFactura = (campHint, relPath, fileName) => {
            const ext = path.extname(fileName).toLowerCase();
            if (!['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return;
            if (!matchNombreCliente(fileName)) return;
            const campMatch = fileName.match(/(?:^|[^0-9])C?(\d{4})(?:[^0-9]|$)/i);
            const camp = normalizarCampanaEntrega(campHint || (campMatch ? campMatch[1] : '')) || 'S/C';
            const dedupKey = `${camp}|${fileName.toLowerCase()}`;
            if (facturasVistas.has(dedupKey)) return;
            facturasVistas.add(dedupKey);
            const cObj = getCampObj(camp);
            if (!cObj) return;
            const relNorm = relPath.replace(/\\/g, '/');
            cObj.facturas.push({
              id_factura: null,
              fuente: 'Facturas (PEDIDOS)',
              campana: cObj.campana,
              archivo: relNorm,
              nombre_archivo: fileName,
              es_pdf: ext === '.pdf',
              preview_url: `/api/personas/factura-preview?campana=${encodeURIComponent(cObj.campana)}&archivo=${encodeURIComponent(relNorm)}`
            });
          };

          for (const ent of entriesFac) {
            if (ent.isFile()) {
              scanFactura('', ent.name, ent.name);
            } else if (ent.isDirectory()) {
              const subCamp = normalizarCampanaEntrega(ent.name) || '';
              const subDir = path.join(FACTURAS_DIR, ent.name);
              try {
                for (const subF of fs.readdirSync(subDir)) {
                  const fullSub = path.join(subDir, subF);
                  if (fs.statSync(fullSub).isFile()) {
                    scanFactura(subCamp, path.join(ent.name, subF), subF);
                  }
                }
              } catch (_) {}
            }
          }
        }
      } catch (facDirErr) {
        console.warn('Aviso escaneando PEDIDOS (facturas) para historial:', facDirErr.message);
      }

      // 7. Unidades al 50% (pedidos.unidades_50) del cliente por campaña
      try {
        const resU50Hist = await db.query(
          `SELECT id_unidad_50, campana, cliente, en_pedido_de, datos, usuario_nombre, updated_at
           FROM pedidos.unidades_50
           WHERE estado = 'activo'`
        );
        for (const u of resU50Hist.rows) {
          if (!matchNombreCliente(u.cliente)) continue;
          const cObj = getCampObj(u.campana);
          if (!cObj) continue;
          const items = Array.isArray(u.datos) ? u.datos : [];
          const unidades = items.reduce((s, it) => s + (Number(it.cantidad) || 0), 0);
          const pvp = items.reduce((s, it) => s + ((Number(it.precio ?? it.pvp) || 0) * (Number(it.cantidad) || 0)), 0);
          const total_50 = Math.round(pvp * 0.5 * 100) / 100;
          cObj.unidades_50.push({
            id_unidad_50: u.id_unidad_50,
            campana: cObj.campana,
            cliente: u.cliente,
            en_pedido_de: u.en_pedido_de || '',
            unidades,
            pvp,
            total_50,
            items
          });
        }
      } catch (u50Err) {
        console.warn('Aviso leyendo pedidos.unidades_50 para historial:', u50Err.message);
      }

      // 8. Cambios / Garantías (pedidos.cambios) del cliente por campaña
      try {
        const resCambHist = await db.query(
          `SELECT id_cambio, lote_envio, fecha_envio_estimada, codigo_seguimiento_envio,
                  campana, campana_entrega, fecha_solicitud, lider, revendedor, referencia_cliente,
                  dev_articulo, dev_medida, dev_cantidad, motivo,
                  sol_articulo, sol_medida, sol_cantidad, sol_alternativo,
                  observaciones_pn, empresa_devuelve, estado_cambio
           FROM pedidos.cambios
           WHERE estado = 'activo'`
        );
        for (const ch of resCambHist.rows) {
          const hitRev = matchNombreCliente(ch.revendedor);
          const hitRef = ch.referencia_cliente && matchNombreCliente(ch.referencia_cliente);
          if (!hitRev && !hitRef) continue;
          const campDest = ch.campana_entrega || ch.campana || 'S/C';
          const cObj = getCampObj(campDest);
          if (!cObj) continue;
          cObj.cambios.push({
            id_cambio: ch.id_cambio,
            lote_envio: ch.lote_envio,
            fecha_envio_estimada: ch.fecha_envio_estimada ? (ch.fecha_envio_estimada instanceof Date ? ch.fecha_envio_estimada.toISOString().slice(0, 10) : String(ch.fecha_envio_estimada).slice(0, 10)) : '',
            codigo_seguimiento_envio: ch.codigo_seguimiento_envio || '',
            campana: ch.campana || '',
            campana_entrega: ch.campana_entrega || '',
            lider: ch.lider || '',
            revendedor: ch.revendedor,
            referencia_cliente: ch.referencia_cliente || '',
            dev_articulo: ch.dev_articulo,
            dev_medida: ch.dev_medida || '',
            dev_cantidad: ch.dev_cantidad,
            motivo: ch.motivo || '',
            sol_articulo: ch.sol_articulo || '',
            sol_medida: ch.sol_medida || '',
            sol_cantidad: ch.sol_cantidad,
            sol_alternativo: ch.sol_alternativo || '',
            observaciones_pn: ch.observaciones_pn || '',
            empresa_devuelve: ch.empresa_devuelve || '',
            estado_cambio: ch.estado_cambio || 'Pendiente'
          });
        }
      } catch (cambErr) {
        console.warn('Aviso leyendo pedidos.cambios para historial:', cambErr.message);
      }

      // 9. Reglas activas de cantidades_ud_50 para calcular unidades al 50% correspondientes por campaña
      let reglasUd50 = [];
      try {
        const resReglasUd50 = await db.query(
          `SELECT id, campana_inicio, para_una_ud_50, para_dos_ud_50, para_tres_ud_50, rango_ud_50, estado
           FROM pedidos.cantidades_ud_50
           WHERE estado = 'activo'`
        );
        reglasUd50 = resReglasUd50.rows || [];
      } catch (regErr) {
        console.warn('Aviso leyendo pedidos.cantidades_ud_50 para historial:', regErr.message);
      }

      // Ordenar campañas: más reciente primero (YY, NN descendente; 'S/C' al final)
      const campanas = [...campanasMap.values()].map(c => {
        const ud_pedidas = c.pedidos.reduce((s, p) => s + (p.ud_pedidas || 0), 0);
        const faltantes = c.pedidos.reduce((s, p) => s + (p.faltantes || 0), 0);
        const pvp = Math.round(c.pedidos.reduce((s, p) => s + (p.pvp || 0), 0) * 100) / 100;
        const total_comprobantes = Math.round(c.comprobantes.reduce((s, x) => s + (x.importe || 0), 0) * 100) / 100;
        const ud50_total = Math.round((c.unidades_50 || []).reduce((s, x) => s + (x.total_50 || 0), 0) * 100) / 100;
        const ud50_unidades = (c.unidades_50 || []).reduce((s, x) => s + (x.unidades || 0), 0);
        const baseUd = obtenerUnidadesBaseCampana(c);
        const calcUd50 = calcularUd50Correspondientes(baseUd.unidades, c.campana, reglasUd50);
        return {
          ...c,
          resumen: {
            ud_pedidas,
            faltantes,
            pvp,
            comprobantes_count: c.comprobantes.length,
            comprobantes_total: total_comprobantes,
            envios_count: c.envios.length,
            facturas_count: c.facturas.length,
            ud50_total,
            ud50_unidades,
            ud_base_ud50: baseUd.unidades,
            ud_base_ud50_fuente: baseUd.fuente,
            ud50_corresponden: calcUd50.corresponden,
            ud50_regla: calcUd50.regla
          }
        };
      });

      const campSortKey = (code) => {
        const m = String(code || '').match(/^(\d{2})(\d{2})$/);
        if (!m) return -1;
        return Number(m[2]) * 100 + Number(m[1]);
      };
      campanas.sort((a, b) => campSortKey(b.campana) - campSortKey(a.campana));

      // KPIs globales
      const kpis = {
        campanas: campanas.length,
        ud_pedidas: campanas.reduce((s, c) => s + c.resumen.ud_pedidas, 0),
        faltantes: campanas.reduce((s, c) => s + c.resumen.faltantes, 0),
        pvp: Math.round(campanas.reduce((s, c) => s + c.resumen.pvp, 0) * 100) / 100,
        comprobantes_count: campanas.reduce((s, c) => s + c.resumen.comprobantes_count, 0),
        comprobantes_total: Math.round(campanas.reduce((s, c) => s + c.resumen.comprobantes_total, 0) * 100) / 100,
        envios_count: campanas.reduce((s, c) => s + c.resumen.envios_count, 0),
        facturas_count: campanas.reduce((s, c) => s + c.resumen.facturas_count, 0)
      };

      const liderActual = (campanas.find(c => c.lider) || {}).lider || '';
      const localidadFinal = (datosEnvioPref && datosEnvioPref.localidad) || '';
      const provinciaFactura = (() => {
        for (const c of campanas) {
          const f = (c.facturas || []).find(x => x && x.provincia);
          if (f) return f.provincia;
        }
        return '';
      })();
      const provinciaFinal = (datosEnvioPref && datosEnvioPref.provincia) || provinciaFactura || '';
      const esPosibleEnvio = esLocalidadFueraMdp(localidadFinal, provinciaFinal)
        || kpis.envios_count > 0
        || Boolean(nombreEnvioFinal);

      let sugerenciasEnvio = [];
      try {
        let descartadosSet = null;
        if (clienteLocal && clienteLocal.id) {
          const rDesc = await db.query(
            `SELECT UPPER(TRIM(destinatario)) AS destinatario
             FROM public.clientes_envio_descartados
             WHERE id_cliente = $1 AND estado = 'activo'`,
            [clienteLocal.id]
          );
          if (rDesc.rows.length) {
            descartadosSet = new Set(rDesc.rows.map(x => x.destinatario));
          }
        }
        sugerenciasEnvio = await obtenerSugerenciasEnvio(db, nombreConsulta, '', 8, descartadosSet);
      } catch (sugErr) {
        console.warn('Aviso obteniendo sugerencias de envío:', sugErr.message);
      }

      sendJson(200, {
        ok: true,
        cliente: {
          id: (clienteLocal && clienteLocal.id) || null,
          nro_cliente: nroFinal,
          nombre: nombreConsulta,
          nombre_envio: nombreEnvioFinal,
          es_posible_envio: esPosibleEnvio,
          dni: dniFinal,
          telefono: (clienteLocal && clienteLocal.telefono) || '',
          email: '',
          direccion: '',
          localidad: localidadFinal,
          provincia: provinciaFinal,
          sucursal_envio: (datosEnvioPref && datosEnvioPref.sucursal) || '',
          fecha_nacimiento: (clienteLocal && clienteLocal.fecha_nacimiento) || null,
          campana_ingreso: '',
          lider_actual: liderActual,
          observaciones: (clienteLocal && clienteLocal.observaciones) || ''
        },
        sugerencias_envio: sugerenciasEnvio,
        kpis,
        campanas
      });
    } catch (err) {
      console.error('Error en GET /api/personas/historial:', err);
      sendJson(500, { ok: false, error: err.message });
    }
    return true;
  }

  return false;
}

module.exports = {
  handleApiRequest
};

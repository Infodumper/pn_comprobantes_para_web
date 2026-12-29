const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FACTURAS_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

const STOP_WORDS_DESC = new Set([
  'DE', 'LA', 'EL', 'LOS', 'LAS', 'Y', 'CON', 'EN', 'POR', 'PARA',
  'UN', 'UNA', 'AL', 'DEL', 'X', 'C', 'U', 'CLU', 'EXT', 'MAS'
]);

const GENERIC_WORDS_DESC = new Set([
  'ANILLO', 'ANILLOS', 'AROS', 'ARO', 'DIJE', 'DIJES', 'CADENA', 'CADENAS',
  'PULSERA', 'PULSERAS', 'GARGANTILLA', 'GARGANTILL', 'ALIANZA', 'ALIANZAS',
  'CONJUNTO', 'CONJUNTOS', 'TOBILLERA', 'TOBILLERAS', 'ACERO', 'MUJER', 'HOMBRE'
]);

const OCR_CONFUSABLE_PAIRS = new Set([
  '0O', 'O0', '0Q', 'Q0', '0D', 'D0',
  '1I', 'I1', '1L', 'L1', 'IL', 'LI', '1T', 'T1',
  '5S', 'S5', '8B', 'B8', '8E', 'E8', '6E', 'E6', '6G', 'G6',
  '2Z', 'Z2', '4A', 'A4', 'A&', '&A', '8S', 'S8', '3B', 'B3', '38', '83'
]);

function normDescText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ocrLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cb = b[j - 1];
      let subCost = 0;
      if (ca !== cb) {
        subCost = OCR_CONFUSABLE_PAIRS.has(ca + cb) ? 0.25 : 1.0;
      }
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + subCost
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function simpleEditDist(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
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

function commonPrefix(strings) {
  if (!strings || strings.length === 0) return '';
  let pref = strings[0];
  for (let i = 1; i < strings.length; i++) {
    while (pref && !strings[i].startsWith(pref)) {
      pref = pref.slice(0, -1);
    }
  }
  return pref;
}

function construirIndiceCatalogo(rows) {
  const byCode = new Map();
  const descMap = new Map();

  for (const r of (rows || [])) {
    const codigo = String(r.codigo || '').trim().toUpperCase();
    if (!codigo || codigo.length < 5) continue;
    const descripcion = String(r.descripcion || '').trim();
    const precio = r.precio != null ? Math.round(Number(r.precio)) : null;
    const entry = { codigo, descripcion, precio };
    byCode.set(codigo, entry);

    const nd = normDescText(descripcion);
    if (!nd || nd.length < 6) continue;
    const key = `${nd}|${precio || 0}`;
    if (!descMap.has(key)) {
      const rawTokens = nd.split(' ').filter(t => t.length >= 2 && !STOP_WORDS_DESC.has(t));
      const tokens = rawTokens.map(t => ({
        word: t,
        weight: GENERIC_WORDS_DESC.has(t) ? 0.35 : 1.0,
        generic: GENERIC_WORDS_DESC.has(t)
      }));
      const totalWeight = tokens.reduce((acc, t) => acc + t.weight, 0);
      descMap.set(key, {
        key,
        normDesc: nd,
        descripcion,
        precio,
        tokens,
        totalWeight,
        codigos: [codigo]
      });
    } else {
      descMap.get(key).codigos.push(codigo);
    }
  }

  return {
    byCode,
    allCodes: Array.from(byCode.keys()),
    descGroups: Array.from(descMap.values()).filter(g => g.tokens.length >= 2)
  };
}

function extractUnitPricesFromOcr(rawText) {
  const prices = new Set();
  const s = String(rawText || '');
  // Montos típicos de unitarios: 11000.00, 11000,00, 11000,0C, 3990000 (sin coma), 2100C
  const re1 = /\b([1-9]\d{3,5})[.,][0-9oOC]{2}\b/g;
  let m;
  while ((m = re1.exec(s)) !== null) {
    const v = parseInt(m[1], 10);
    if (v >= 3000 && v <= 500000) prices.add(v);
  }
  const re2 = /\b([1-9]\d{3,4})00\b/g;
  while ((m = re2.exec(s)) !== null) {
    const v = parseInt(m[1], 10);
    if (v >= 3000 && v <= 500000) prices.add(v);
  }
  const re3 = /\b([1-9]\d{3})C\b/g;
  while ((m = re3.exec(s)) !== null) {
    const v = parseInt(m[1] + '0', 10);
    if (v >= 3000 && v <= 500000) prices.add(v);
  }
  return prices;
}

function extraerTokensCodigoOcr(rawText) {
  const s = String(rawText || '').toUpperCase();
  const tokens = new Set();

  // 1. Códigos separados por espacios: "A R 4094 R", "DI 9275A", "D1 1851 R"
  const spacedRe = /\b([A-Z0-9])\s?([A-Z01])\s+([0-9OSBIZLEG&]{3,5})\s?([A-Z0-9OSBIZLEG&]{1,4})\b/g;
  let m;
  while ((m = spacedRe.exec(s)) !== null) {
    const joined = (m[1] + m[2] + m[3] + m[4]).replace(/[^A-Z0-9&]/g, '');
    if (joined.length >= 6 && joined.length <= 11 && !joined.startsWith('INS')) {
      tokens.add(joined);
    }
  }

  // 2. Tokens continuos alfanuméricos (incluyendo & por A, y recortando guiones finales)
  const contRe = /(?:^|[\s(])([A-Z0-9&]{6,12})(?=[\s).,;:\-—]|$)/g;
  while ((m = contRe.exec(s)) !== null) {
    const tok = m[1].replace(/[^A-Z0-9&]/g, '');
    if (tok.length < 6 || tok.length > 11) continue;
    if (tok.startsWith('INS')) continue;
    // Debe tener al menos 2 letras y 2 dígitos (o caracteres confusables)
    const nLet = (tok.match(/[A-Z]/g) || []).length;
    const nDig = (tok.match(/[0-9]/g) || []).length;
    if (nLet >= 2 && nDig >= 2) {
      tokens.add(tok);
    }
  }

  return Array.from(tokens);
}

function matchDescWindow(group, textWords, blockedSpans = null) {
  if (!group.tokens.length || !textWords.length) return null;
  const winSize = Math.min(textWords.length, group.tokens.length + 3);
  const isBlocked = (idx) => blockedSpans && blockedSpans.some(sp => idx >= sp.start && idx < sp.end);
  let best = null;

  for (let start = 0; start <= textWords.length - 1; start++) {
    if (isBlocked(start)) continue;
    const end = Math.min(textWords.length, start + winSize);
    const slice = textWords.slice(start, end);
    let matchedWeight = 0;
    let specificMatched = 0;
    const usedPos = new Set();

    for (const tk of group.tokens) {
      let bestWordScore = 0;
      let bestPos = -1;
      for (let k = 0; k < slice.length; k++) {
        if (usedPos.has(k) || isBlocked(start + k)) continue;
        const w = slice[k];
        if (w === tk.word) {
          bestWordScore = 1.0;
          bestPos = k;
          break;
        }
        if (tk.word.length >= 4 && w.length >= 4) {
          const d = simpleEditDist(tk.word, w);
          if (d === 1 && 0.85 > bestWordScore) {
            bestWordScore = 0.85;
            bestPos = k;
          } else if (tk.word.length >= 7 && w.length >= 6 && d === 2 && 0.72 > bestWordScore) {
            bestWordScore = 0.72;
            bestPos = k;
          } else if (tk.word.length >= 6 && (tk.word.includes(w) || w.includes(tk.word)) && w.length >= 4 && 0.75 > bestWordScore) {
            bestWordScore = 0.75;
            bestPos = k;
          }
        }
        // Palabra partida por OCR en dos tokens contiguos (ej. "D"+"IE" vs "DIJE", "ES"+"ENDOR" vs "ESPLENDOR")
        if (k + 1 < slice.length && !usedPos.has(k + 1) && !isBlocked(start + k + 1) && tk.word.length >= 4) {
          const joined = w + slice[k + 1];
          const maxDist = tk.word.length >= 6 ? 2 : 1;
          if (Math.abs(joined.length - tk.word.length) <= maxDist && simpleEditDist(tk.word, joined) <= maxDist && 0.8 > bestWordScore) {
            bestWordScore = 0.8;
            bestPos = k;
          }
        }
      }
      if (bestWordScore > 0) {
        matchedWeight += tk.weight * bestWordScore;
        if (bestPos >= 0) usedPos.add(bestPos);
        if (!tk.generic && bestWordScore >= 0.72) specificMatched++;
      }
    }

    const recall = group.totalWeight > 0 ? matchedWeight / group.totalWeight : 0;
    const posArr = Array.from(usedPos);
    const spanStart = posArr.length ? start + Math.min(...posArr) : start;
    const spanEnd = posArr.length ? start + Math.max(...posArr) + 1 : end;
    const spanLen = spanEnd - spanStart;
    // Penalizar ventanas estiradas que invaden descripciones vecinas
    const compactness = recall - 0.02 * Math.max(0, spanLen - group.tokens.length);
    if (
      !best ||
      compactness > best.compactness + 1e-6 ||
      (Math.abs(compactness - best.compactness) <= 1e-6 &&
        (recall > best.recall ||
          (recall === best.recall && (spanLen < best.spanLen || (spanLen === best.spanLen && specificMatched > best.specificMatched)))))
    ) {
      best = { recall, compactness, specificMatched, start: spanStart, end: spanEnd, spanLen };
    }
  }

  return best;
}

function extraerItemsConCatalogo(rawText, catalogoIndex) {
  if (!catalogoIndex || !catalogoIndex.allCodes || catalogoIndex.allCodes.length === 0) {
    // Fallback sin catálogo
    const items = [];
    const vistos = new Set();
    const codeRegex = /\b((?:AL|AN|AR|CA|CJ|DI|ES|GA|PU|RO|TO)\d{4}[A-Z0-9]{1,4})\b/g;
    let mc;
    while ((mc = codeRegex.exec(String(rawText || ''))) !== null) {
      const cod = mc[1].toUpperCase();
      if (!vistos.has(cod)) {
        vistos.add(cod);
        items.push({ codigo: cod });
      }
    }
    return items;
  }

  const prices = extractUnitPricesFromOcr(rawText);
  const candTokens = extraerTokensCodigoOcr(rawText);
  const textNorm = normDescText(rawText);
  const textWords = textNorm ? textNorm.split(' ') : [];

  const acceptedByCode = new Map();
  const acceptedDescNorms = new Set();
  const usedSpans = [];

  const registrarSpanAceptado = (descripcion) => {
    const nd = normDescText(descripcion);
    if (!nd) return;
    acceptedDescNorms.add(nd);
    // Reservar la ventana de palabras en texto_ocr para que el Paso 3 no re-asigne esas mismas palabras a otro artículo
    const rawTokens = nd.split(' ').filter(t => t.length >= 2 && !STOP_WORDS_DESC.has(t));
    if (rawTokens.length >= 2) {
      const tokens = rawTokens.map(t => ({
        word: t,
        weight: GENERIC_WORDS_DESC.has(t) ? 0.35 : 1.0,
        generic: GENERIC_WORDS_DESC.has(t)
      }));
      const totalWeight = tokens.reduce((acc, t) => acc + t.weight, 0);
      const hit = matchDescWindow({ tokens, totalWeight }, textWords);
      if (hit && hit.recall >= 0.55) {
        usedSpans.push({ start: hit.start, end: hit.end });
      }
    }
  };

  // Paso 1: Match exacto de códigos contra catálogo
  for (const tok of candTokens) {
    const exact = catalogoIndex.byCode.get(tok);
    if (exact && !acceptedByCode.has(exact.codigo)) {
      acceptedByCode.set(exact.codigo, {
        codigo: exact.codigo,
        descripcion: exact.descripcion,
        precio: exact.precio,
        metodo: 'codigo_exacto'
      });
      if (exact.descripcion) registrarSpanAceptado(exact.descripcion);
    }
  }

  // Paso 2: Match difuso de códigos OCR contra catálogo (D1->DI, S->5, B->8, E->6, &->A, etc.)
  for (const tok of candTokens) {
    if (catalogoIndex.byCode.has(tok)) continue;
    let bestCode = null;
    let bestDist = Infinity;
    let bestBoost = 0;

    for (const catCode of catalogoIndex.allCodes) {
      if (Math.abs(catCode.length - tok.length) > 1) continue;
      // Los primeros 2 caracteres deben coincidir o ser confusables (ej. D1 <-> DI, G4 <-> GA)
      const prefDist = ocrLevenshtein(tok.slice(0, 2), catCode.slice(0, 2));
      if (prefDist > 0.5) continue;

      const dist = ocrLevenshtein(tok, catCode);
      if (dist > 1.5) continue;

      const entry = catalogoIndex.byCode.get(catCode);
      let boost = 0;
      if (entry.precio && prices.has(entry.precio)) boost += 0.35;

      const effScore = dist - boost;
      if (effScore < (bestDist - bestBoost)) {
        bestDist = dist;
        bestBoost = boost;
        bestCode = catCode;
      }
    }

    if (bestCode && (bestDist <= 1.0 || (bestDist <= 1.5 && bestBoost > 0))) {
      if (!acceptedByCode.has(bestCode)) {
        const entry = catalogoIndex.byCode.get(bestCode);
        acceptedByCode.set(bestCode, {
          codigo: entry.codigo,
          descripcion: entry.descripcion,
          precio: entry.precio,
          metodo: 'codigo_ocr'
        });
        if (entry.descripcion) registrarSpanAceptado(entry.descripcion);
      }
    }
  }

  // Paso 3: Match por descripción + precio del catálogo (rescata ítems cuyos códigos fueron tachados o ilegibles)
  const descMatches = [];
  for (const group of catalogoIndex.descGroups) {
    if (acceptedDescNorms.has(group.normDesc)) continue;
    const hit = matchDescWindow(group, textWords);
    if (!hit) continue;
    const hasPrice = Boolean(group.precio && prices.has(group.precio));
    const ok = (hit.recall >= 0.80 && hit.specificMatched >= 2)
      || (hit.recall >= 0.74 && hit.specificMatched >= 1 && hasPrice && group.tokens.length >= 3);
    if (!ok) continue;

    descMatches.push({
      group,
      hit,
      hasPrice,
      score: hit.recall + (hasPrice ? 0.15 : 0) + (hit.specificMatched * 0.03)
    });
  }

  descMatches.sort((a, b) => b.score - a.score);

  for (const dm of descMatches) {
    const { group, hasPrice } = dm;
    let hit = dm.hit;
    if (acceptedDescNorms.has(group.normDesc)) continue;
    // Evitar solapar la misma frase de la factura con otro producto similar;
    // si solapa, reintentar buscando fuera de los spans ya ocupados (para renglones vecinos similares).
    const checkOverlap = (h) => usedSpans.some(sp => {
      const inter = Math.min(sp.end, h.end) - Math.max(sp.start, h.start);
      const minLen = Math.min(sp.end - sp.start, h.end - h.start);
      return inter > 0 && (inter / Math.max(1, minLen)) >= 0.55;
    });
    if (checkOverlap(hit)) {
      const altHit = matchDescWindow(group, textWords, usedSpans);
      const altOk = altHit && (
        (altHit.recall >= 0.80 && altHit.specificMatched >= 2)
        || (altHit.recall >= 0.74 && altHit.specificMatched >= 1 && hasPrice && group.tokens.length >= 3)
      );
      if (!altOk || checkOverlap(altHit)) continue;
      hit = altHit;
    }

    usedSpans.push({ start: hit.start, end: hit.end });
    acceptedDescNorms.add(group.normDesc);

    if (group.codigos.length === 1) {
      const cod = group.codigos[0];
      if (!acceptedByCode.has(cod)) {
        acceptedByCode.set(cod, {
          codigo: cod,
          descripcion: group.descripcion,
          precio: group.precio,
          metodo: 'catalogo_desc'
        });
      }
    } else {
      // Familia con talles/medidas: buscar si algún token OCR se acerca a alguna variante de la familia
      let bestVar = null;
      let bestVarDist = Infinity;
      for (const tok of candTokens) {
        for (const cod of group.codigos) {
          const d = ocrLevenshtein(tok, cod);
          if (d < bestVarDist) {
            bestVarDist = d;
            bestVar = cod;
          }
        }
      }
      if (bestVar && bestVarDist <= 2.25 && !acceptedByCode.has(bestVar)) {
        acceptedByCode.set(bestVar, {
          codigo: bestVar,
          descripcion: group.descripcion,
          precio: group.precio,
          metodo: 'catalogo_desc_ocr'
        });
      } else {
        const pref = commonPrefix(group.codigos);
        const famCode = pref ? `${pref}?` : group.codigos[0];
        if (!acceptedByCode.has(famCode)) {
          acceptedByCode.set(famCode, {
            codigo: famCode,
            descripcion: group.descripcion,
            precio: group.precio,
            metodo: 'catalogo_familia'
          });
        }
      }
    }
  }

  return Array.from(acceptedByCode.values());
}

function runOcrOnFolder(folderPath) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(__dirname, 'extract_ocr.ps1');
    execFile(
      'powershell',
      ['-ExecutionPolicy', 'Bypass', '-NoProfile', '-File', scriptPath, '-FolderPath', folderPath],
      { maxBuffer: 25 * 1024 * 1024, timeout: 600000 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          const clean = String(stdout || '').replace(/^\uFEFF/, '').trim();
          const startIdx = clean.indexOf('{');
          if (startIdx === -1) return resolve({});
          const parsed = JSON.parse(clean.slice(startIdx));
          resolve(parsed || {});
        } catch (e) {
          reject(new Error(`Error parseando salida OCR: ${e.message}`));
        }
      }
    );
  });
}

function parseMoneyToken(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  // Normalizar errores frecuentes de OCR en montos ($ leído como S, s, 5 o 3 delante de 6+ dígitos; I/l por 1; o/O por 0)
  s = s.replace(/^[sS$]\s*/, '');
  s = s.replace(/[oO]/g, '0');
  s = s.replace(/[Il]/g, '1');
  s = s.replace(/\s+/g, '');
  // Si tiene coma o punto decimal al final (2 dígitos)
  s = s.replace(/,/g, '.');
  const m = s.match(/^(\d+(?:\.\d{1,2})?)$/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? Math.round(val * 100) / 100 : null;
}

function extractMoneyCandidates(text) {
  const cleaned = String(text || '')
    .replace(/\bS\s*I\s*(\d)/gi, '$ 1$1')
    .replace(/\bSI\s*(\d)/g, '$ 1$1')
    .replace(/([sS$])\s*([0-9oOIl]{3,}[.,][0-9oO]{2})/g, '$1 $2');

  const out = [];
  const regex = /(?:[$sS53]\s*)?([0-9oOIl]{4,7}[.,][0-9oO]{2})/g;
  let m;
  while ((m = regex.exec(cleaned)) !== null) {
    const full = m[0];
    let numStr = m[1].replace(/[oO]/g, '0').replace(/[Il]/g, '1').replace(',', '.');
    let val = parseFloat(numStr);
    if (!Number.isFinite(val) || val <= 0) continue;

    // Caso típico OCR: "$311800,00" -> "5311800,00" o "3299400,00" (un 5 o 3 pegado adelante en lugar de $)
    if (/^[53]\d{5,6}\.\d{2}$/.test(numStr) && val >= 3000000) {
      const stripped = parseFloat(numStr.slice(1));
      if (stripped >= 20000 && stripped <= 2500000) {
        out.push({ val: stripped, raw: full, idx: m.index, stripped: true });
        continue;
      }
    }
    // También contemplar si un 5 pegado generó 5154300.00 -> 154300.00 o 5109500.00 -> 109500.00
    if (/^[53]\d{5}\.\d{2}$/.test(numStr) && val >= 3000000) {
      out.push({ val: parseFloat(numStr.slice(1)), raw: full, idx: m.index, stripped: true });
      continue;
    }
    if (/^5[1-9]\d{4,5}\.\d{2}$/.test(numStr) && val >= 500000) {
      out.push({ val, raw: full, idx: m.index, altVal: parseFloat(numStr.slice(1)) });
      continue;
    }
    out.push({ val, raw: full, idx: m.index });
  }
  return out;
}

function parseFechaDDMMYYYY(text) {
  if (!text) return null;
  const m = String(text).match(/Fecha(?:\s+pedido)?\s*[:.]?\s*(\d{1,2})\s*[\/.,-]\s*(\d{1,2})\s*[\/.,-]\s*(20\d{2})/i)
    || String(text).match(/Fecha(?:\s+pedido)?\s*[:.]?\s*(\d{1,2})\s*[\/.,-]\s*(\d{2})1(20\d{2})/i)
    || String(text).match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (!m) return null;
  const dd = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const yyyy = parseInt(m[3], 10);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yyyy < 2020 || yyyy > 2035) return null;
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function parsearFacturaOcr(rawText, fileName, campanaHint, catalogoIndex = null) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  const baseSinExt = path.basename(fileName, path.extname(fileName));

  // 1. Campaña
  let campana = String(campanaHint || '').trim().toUpperCase().replace(/^C/, '');
  if (!/^\d{4}$/.test(campana)) {
    const mc = baseSinExt.match(/(?:^|\D)C?(\d{4})(?:\D|$)/i);
    campana = mc ? mc[1] : '';
  }

  // 2. Número de cliente y nombre
  let nro_cliente = null;
  let cliente = '';
  let dni = null;

  const mCliPaper = text.match(/CLIENTE\s*Nro\s*[:.]?\s*(\d{4,7})\s+([A-ZÁÉÍÓÚÑ\s]{3,55}?)\s*(?:[-•·]\s*(?:DNI|DEX|DN1|DU)\s*[:.]?\s*(\d{6,9})|LIDER|DISTRIB|GERENTE|DETALLE)/i);
  const mCliPdf = text.match(/CLIENTE\s*[:.]?\s*Nro\s*(\d{4,7})\s*[-–]?\s*([A-ZÁÉÍÓÚÑ\s]{3,55}?)\s*(?:DETALLE|FECHA|LIDER)/i);
  const mNroSolo = text.match(/CLIENTE\s*[:.]?\s*Nro\s*[:.]?\s*(\d{4,7})/i);

  if (mCliPaper) {
    nro_cliente = parseInt(mCliPaper[1], 10);
    cliente = mCliPaper[2].trim();
    if (mCliPaper[3]) dni = mCliPaper[3].trim();
  } else if (mCliPdf) {
    nro_cliente = parseInt(mCliPdf[1], 10);
    cliente = mCliPdf[2].trim();
  } else if (mNroSolo) {
    nro_cliente = parseInt(mNroSolo[1], 10);
  }

  if (!dni) {
    const mDni = text.match(/\b(?:DNI|DEX|DN1)\s*[:.]?\s*(\d{6,9})\b/i);
    if (mDni) dni = mDni[1];
  }

  // Fallback nombre cliente desde el nombre del archivo ("1226 DEL VALLE NORMA")
  if (!cliente || /LIDER|ESTEVEZ/i.test(cliente)) {
    const fromFile = baseSinExt.replace(/^C?\d{4}\s+/i, '').trim().toUpperCase();
    if (fromFile) cliente = fromFile;
  } else {
    cliente = cliente.replace(/\s+/g, ' ').trim().toUpperCase();
  }

  // 3. Líder
  let lider = null;
  const mLider = text.match(/LIDER[O0r:]?\s*[:.]?\s*([A-ZÁÉÍÓÚÑ?]{3,}(?:\s+[A-ZÁÉÍÓÚÑ?]{2,}){1,3}?)(?=\s+(?:DISTRIB|GERENTE|TE\b|Pedido|REYES|P\s*\d|Semijoyas|FECHA|$))/i);
  if (mLider) {
    lider = mLider[1].replace(/\?/g, 'Z').replace(/ESTÉVEZ/i, 'ESTEVEZ').replace(/ESTEVE\b/i, 'ESTEVEZ').trim().toUpperCase();
  } else if (/EST[EÉ]VE[Z?]\s+PAOLA\s+ADRIANA/i.test(text)) {
    lider = 'ESTEVEZ PAOLA ADRIANA';
  }

  // 4. Número de pedido
  let nro_pedido = null;
  const mPed = text.match(/Ped['i]?d[o0]\s*(?:N[°'"´]?\s*)?[:.]?\s*(\d{6,8})/i)
    || text.match(/\bP\s*(1\d{6})\b/i);
  if (mPed) nro_pedido = mPed[1];

  // 5. Fecha de pedido
  const fecha_pedido = parseFechaDDMMYYYY(text);

  // 6. Provincia
  let provincia = null;
  const mProv = text.match(/\b(BUENOS AIRES|NEUQUEN|NEUQUÉN|RIO NEGRO|RÍO NEGRO|CHUBUT|SANTA CRUZ|TIERRA DEL FUEGO|LA PAMPA|CORDOBA|CÓRDOBA|MENDOZA|SANTA FE|CABA|CAPITAL FEDERAL)\b/i);
  if (mProv) provincia = mProv[1].toUpperCase();

  // 7. Unidades pedidas / entregadas
  let unidades_pedidas = null;
  let unidades_entregadas = null;
  const mUp = text.match(/Unidades\s+pedidas\s*[:.]?\s*(\d{1,3})/i)
    || text.match(/Total\s+Unidades\s*[:.]?\s*(\d{1,3})/i);
  const mUe = text.match(/Unidades\s+entregadas\s*[:.]?\s*(\d{1,3})/i);
  if (mUp) unidades_pedidas = parseInt(mUp[1], 10);
  if (mUe) unidades_entregadas = parseInt(mUe[1], 10);
  if (unidades_pedidas === null && unidades_entregadas !== null) unidades_pedidas = unidades_entregadas;
  if (unidades_entregadas === null && unidades_pedidas !== null) unidades_entregadas = unidades_pedidas;

  // 8. Porcentaje de ganancia / comisión
  let ganancia_pct = null;
  const mPct = text.match(/(?:Ganancia|COMISI[OÓ]N)\s*[:.]?\s*(\d{1,2})(?:[.,]\d{1,2})?\s*%/i);
  if (mPct) {
    const p = parseFloat(mPct[1]);
    if (p >= 10 && p <= 60) ganancia_pct = p;
  }

  // 9. Totales (Total PVP, Ganancia $, Total a pagar) con validación matemática
  let total_pvp = null;
  let ganancia_monto = null;
  let total_a_pagar = null;
  let subtotal_semijoyas = null;
  let voucher_incorp = 0;

  // 9a. Formato digital PDF ("TOTAL PVP : $ 112900.00 COMISION : 25 % : $ 28225.00 TOTAL A PAGAR : $ 84675.00")
  const mPdfPvp = text.match(/TOTAL\s+PVP\s*[:.]?\s*\$?\s*([0-9.,]+)/i);
  const mPdfCom = text.match(/COMISI[OÓ]N\s*[:.]?\s*\d{1,2}\s*%\s*[:.]?\s*\$?\s*([0-9.,]+)/i);
  const mPdfPag = text.match(/TOTAL\s+A\s+PAGAR\s*[:.]?\s*\$?\s*([0-9.,]+)/i);

  if (mPdfPvp) total_pvp = parseMoneyToken(mPdfPvp[1]);
  if (mPdfCom) ganancia_monto = parseMoneyToken(mPdfCom[1]);
  if (mPdfPag) total_a_pagar = parseMoneyToken(mPdfPag[1]);

  // 9b. Formato impreso en columnas (buscar terna PVP / Ganancia / Total a pagar en los montos extraídos)
  if (!total_pvp || !total_a_pagar) {
    const cands = extractMoneyCandidates(text);
    const vals = [];
    for (const c of cands) {
      vals.push(c.val);
      if (c.altVal) vals.push(c.altVal);
    }

    // Buscar el mejor par (pvp, ganancia) o (pvp, total_a_pagar) que cumpla la matemática de porcentaje
    const pctsToTry = ganancia_pct ? [ganancia_pct] : [30, 25, 20, 35];
    let best = null;

    for (const pct of pctsToTry) {
      for (let i = 0; i < vals.length; i++) {
        const pvp = vals[i];
        if (pvp < 10000 || pvp > 3000000) continue;
        const expectedGan = Math.round(pvp * pct) / 100;
        const expectedPag = Math.round((pvp - expectedGan) * 100) / 100;

        const hasGan = vals.some((v, j) => j !== i && Math.abs(v - expectedGan) <= 5);
        const hasPag = vals.some((v, j) => j !== i && Math.abs(v - expectedPag) <= 5);
        const score = (hasGan ? 2 : 0) + (hasPag ? 2 : 0);

        if (score >= 2) {
          if (!best || score > best.score || (score === best.score && pvp > best.pvp)) {
            best = {
              score,
              pct,
              pvp,
              gan: expectedGan,
              pag: expectedPag
            };
          }
        }
      }
    }

    if (best) {
      total_pvp = total_pvp || best.pvp;
      ganancia_pct = ganancia_pct || best.pct;
      ganancia_monto = ganancia_monto || best.gan;
      total_a_pagar = total_a_pagar || best.pag;
    } else if (!total_pvp && vals.length >= 2) {
      // Fallback: en facturas impresas SubTotal Semijoyas == Total PVP, así que el PVP aparece repetido
      const counts = new Map();
      for (const v of vals) {
        if (v >= 20000 && v <= 3000000) counts.set(v, (counts.get(v) || 0) + 1);
      }
      const repetidos = [...counts.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[0] - a[0]);
      if (repetidos.length > 0) {
        total_pvp = repetidos[0][0];
      }
    }
  }

  // Completar campos faltantes por matemática si tenemos PVP y %
  if (total_pvp && ganancia_pct) {
    if (!ganancia_monto) ganancia_monto = Math.round(total_pvp * ganancia_pct) / 100;
    if (!total_a_pagar) total_a_pagar = Math.round((total_pvp - ganancia_monto) * 100) / 100;
  } else if (total_pvp && ganancia_monto && !total_a_pagar) {
    total_a_pagar = Math.round((total_pvp - ganancia_monto) * 100) / 100;
  } else if (total_pvp && total_a_pagar && !ganancia_monto) {
    ganancia_monto = Math.round((total_pvp - total_a_pagar) * 100) / 100;
  }

  if (total_pvp && !subtotal_semijoyas) {
    subtotal_semijoyas = total_pvp;
  }

  // 10. Detección de códigos de artículos asistida por catálogo (exacto + OCR difuso + descripción/precio)
  const items = extraerItemsConCatalogo(text, catalogoIndex);

  // Si unidades_pedidas faltó en PDF (ej. "Total Unidades :" sin número), inferir por cantidad de ítems
  if (unidades_pedidas === null && items.length > 0) {
    unidades_pedidas = items.length;
    unidades_entregadas = items.length;
  }

  return {
    campana,
    nro_pedido,
    nro_cliente,
    cliente,
    dni,
    lider,
    fecha_pedido,
    provincia,
    unidades_pedidas,
    unidades_entregadas,
    subtotal_semijoyas,
    voucher_incorp,
    total_pvp,
    ganancia_pct,
    ganancia_monto,
    total_a_pagar,
    items_json: items,
    texto_ocr: text
  };
}

async function asegurarTablaHistorialFacturas(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS pedidos.historial_facturas (
      id_factura          SERIAL PRIMARY KEY,
      campana             VARCHAR(10) NOT NULL,
      archivo             TEXT NOT NULL UNIQUE,
      nombre_archivo      TEXT NOT NULL,
      es_pdf              BOOLEAN NOT NULL DEFAULT false,
      nro_pedido          VARCHAR(30),
      nro_cliente         INTEGER,
      cliente             TEXT,
      dni                 VARCHAR(20),
      lider               TEXT,
      fecha_pedido        DATE,
      provincia           VARCHAR(80),
      unidades_pedidas    INTEGER,
      unidades_entregadas INTEGER,
      subtotal_semijoyas  NUMERIC(12,2),
      voucher_incorp      NUMERIC(12,2) DEFAULT 0,
      total_pvp           NUMERIC(12,2),
      ganancia_pct        NUMERIC(5,2),
      ganancia_monto      NUMERIC(12,2),
      total_a_pagar       NUMERIC(12,2),
      items_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
      texto_ocr           TEXT,
      observaciones       TEXT,
      estado              VARCHAR(20) NOT NULL DEFAULT 'activo',
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_historial_facturas_campana ON pedidos.historial_facturas (campana);
    CREATE INDEX IF NOT EXISTS idx_historial_facturas_nro_cliente ON pedidos.historial_facturas (nro_cliente);
  `);
}

async function cargarIndiceCatalogo(db) {
  try {
    const r = await db.query(
      `SELECT codigo, descripcion, precio
       FROM pedidos.catalogo_descripcion
       WHERE codigo IS NOT NULL AND TRIM(codigo) <> ''`
    );
    return construirIndiceCatalogo(r.rows);
  } catch (err) {
    console.warn('No se pudo cargar pedidos.catalogo_descripcion para OCR de facturas:', err.message);
    return null;
  }
}

async function escanearEImportarFacturas(db, facturasRootDir, campanaFiltro = '', opts = {}) {
  const soloNuevas = opts.soloNuevas !== false;
  await asegurarTablaHistorialFacturas(db);
  if (!facturasRootDir || !fs.existsSync(facturasRootDir)) {
    return { ok: false, error: 'Carpeta de facturas no encontrada', procesadas: 0, insertadas: 0, actualizadas: 0, omitidas: 0 };
  }

  let existentesSet = new Set();
  if (soloNuevas) {
    try {
      const rEx = await db.query(`SELECT archivo FROM pedidos.historial_facturas WHERE estado = 'activo'`);
      existentesSet = new Set(rEx.rows.map(r => String(r.archivo || '').replace(/\\/g, '/')));
    } catch (_) {}
  }

  const catalogoIndex = await cargarIndiceCatalogo(db);
  const campFilterClean = String(campanaFiltro || '').trim().toUpperCase().replace(/^C/, '');
  const foldersToScan = [];

  const entries = fs.readdirSync(facturasRootDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const m = ent.name.match(/^C?(\d{4})/i);
    const camp = m ? m[1] : '';
    if (campFilterClean && camp !== campFilterClean) continue;
    foldersToScan.push({ dir: path.join(facturasRootDir, ent.name), relPrefix: ent.name, campana: camp });
  }

  let procesadas = 0;
  let insertadas = 0;
  let actualizadas = 0;
  let omitidas = 0;
  const errores = [];

  for (const folder of foldersToScan) {
    const allFiles = fs.readdirSync(folder.dir).filter(f => {
      const ext = path.extname(f).toLowerCase();
      return FACTURAS_EXTS.has(ext) && fs.statSync(path.join(folder.dir, f)).isFile();
    });
    if (!allFiles.length) continue;

    const files = soloNuevas
      ? allFiles.filter(f => !existentesSet.has(`${folder.relPrefix}/${f}`.replace(/\\/g, '/')))
      : allFiles;
    omitidas += allFiles.length - files.length;
    if (!files.length) continue;

    let ocrMap = {};
    let tmpDir = null;
    try {
      let dirParaOcr = folder.dir;
      if (files.length < allFiles.length) {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnca-fac-'));
        for (const f of files) {
          fs.copyFileSync(path.join(folder.dir, f), path.join(tmpDir, f));
        }
        dirParaOcr = tmpDir;
      }
      ocrMap = await runOcrOnFolder(dirParaOcr);
    } catch (err) {
      errores.push({ carpeta: folder.relPrefix, error: err.message });
      continue;
    } finally {
      if (tmpDir) {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      }
    }

    for (const fileName of files) {
      const relPath = `${folder.relPrefix}/${fileName}`.replace(/\\/g, '/');
      const esPdf = path.extname(fileName).toLowerCase() === '.pdf';
      const ocrEntry = ocrMap[fileName] || {};
      const parsed = parsearFacturaOcr(ocrEntry.rawText || '', fileName, folder.campana, catalogoIndex);

      try {
        const resUp = await db.query(
          `INSERT INTO pedidos.historial_facturas (
             campana, archivo, nombre_archivo, es_pdf,
             nro_pedido, nro_cliente, cliente, dni, lider,
             fecha_pedido, provincia, unidades_pedidas, unidades_entregadas,
             subtotal_semijoyas, voucher_incorp, total_pvp, ganancia_pct,
             ganancia_monto, total_a_pagar, items_json, texto_ocr, updated_at
           ) VALUES (
             $1, $2, $3, $4,
             $5, $6, $7, $8, $9,
             $10, $11, $12, $13,
             $14, $15, $16, $17,
             $18, $19, $20::jsonb, $21, NOW()
           )
           ON CONFLICT (archivo) DO UPDATE SET
             campana = EXCLUDED.campana,
             nombre_archivo = EXCLUDED.nombre_archivo,
             es_pdf = EXCLUDED.es_pdf,
             nro_pedido = COALESCE(pedidos.historial_facturas.nro_pedido, EXCLUDED.nro_pedido),
             nro_cliente = COALESCE(pedidos.historial_facturas.nro_cliente, EXCLUDED.nro_cliente),
             cliente = COALESCE(NULLIF(pedidos.historial_facturas.cliente, ''), EXCLUDED.cliente),
             dni = COALESCE(pedidos.historial_facturas.dni, EXCLUDED.dni),
             lider = COALESCE(pedidos.historial_facturas.lider, EXCLUDED.lider),
             fecha_pedido = COALESCE(pedidos.historial_facturas.fecha_pedido, EXCLUDED.fecha_pedido),
             provincia = COALESCE(pedidos.historial_facturas.provincia, EXCLUDED.provincia),
             unidades_pedidas = COALESCE(pedidos.historial_facturas.unidades_pedidas, EXCLUDED.unidades_pedidas),
             unidades_entregadas = COALESCE(pedidos.historial_facturas.unidades_entregadas, EXCLUDED.unidades_entregadas),
             subtotal_semijoyas = COALESCE(pedidos.historial_facturas.subtotal_semijoyas, EXCLUDED.subtotal_semijoyas),
             total_pvp = COALESCE(pedidos.historial_facturas.total_pvp, EXCLUDED.total_pvp),
             ganancia_pct = COALESCE(pedidos.historial_facturas.ganancia_pct, EXCLUDED.ganancia_pct),
             ganancia_monto = COALESCE(pedidos.historial_facturas.ganancia_monto, EXCLUDED.ganancia_monto),
             total_a_pagar = COALESCE(pedidos.historial_facturas.total_a_pagar, EXCLUDED.total_a_pagar),
             items_json = CASE
               WHEN jsonb_array_length(EXCLUDED.items_json) > jsonb_array_length(pedidos.historial_facturas.items_json)
                 THEN EXCLUDED.items_json
               ELSE pedidos.historial_facturas.items_json
             END,
             texto_ocr = EXCLUDED.texto_ocr,
             updated_at = NOW()
           RETURNING (xmax = 0) AS inserted`,
          [
            parsed.campana || folder.campana || 'S/C',
            relPath,
            fileName,
            esPdf,
            parsed.nro_pedido,
            parsed.nro_cliente,
            parsed.cliente,
            parsed.dni,
            parsed.lider,
            parsed.fecha_pedido,
            parsed.provincia,
            parsed.unidades_pedidas,
            parsed.unidades_entregadas,
            parsed.subtotal_semijoyas,
            parsed.voucher_incorp,
            parsed.total_pvp,
            parsed.ganancia_pct,
            parsed.ganancia_monto,
            parsed.total_a_pagar,
            JSON.stringify(parsed.items_json || []),
            parsed.texto_ocr
          ]
        );
        procesadas++;
        if (resUp.rows[0]?.inserted) insertadas++;
        else actualizadas++;
      } catch (dbErr) {
        errores.push({ archivo: relPath, error: dbErr.message });
      }
    }
  }

  return { ok: true, procesadas, insertadas, actualizadas, omitidas, errores };
}

module.exports = {
  parsearFacturaOcr,
  construirIndiceCatalogo,
  cargarIndiceCatalogo,
  extraerItemsConCatalogo,
  asegurarTablaHistorialFacturas,
  escanearEImportarFacturas
};

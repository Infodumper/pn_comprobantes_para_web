const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { pool } = require('./db.js');

const MINIPEDIDO_BASE_DIR = 'G:\\.shortcut-targets-by-id\\1TCwvDPYSvp6HJ_dn2uIPsV0AOxMGJPTA\\271026 Perla Negra\\11 NACHO ADMINISTRATIVO\\03 Reportes\\Minipedido';

function toInt(val, def = 0) {
  if (val === null || val === undefined || val === '') return def;
  const n = parseInt(String(val).replace(/[^\d\-]/g, ''), 10);
  return isNaN(n) ? def : n;
}

function toNum(val, def = 0) {
  if (val === null || val === undefined || val === '') return def;
  if (typeof val === 'number') return isNaN(val) ? def : val;
  const cleaned = String(val).replace(/\$/g, '').replace(/\./g, '').replace(',', '.').trim();
  const n = parseFloat(cleaned);
  return isNaN(n) ? def : n;
}

function parseLiderSheet(rows) {
  let nombreLider = null;
  let headerCliRow = -1;
  let colMap = { nroCli: 0, cliente: 1, falt: -1, uPed: -1, pvp: -1, extras: -1 };

  // 1. Buscar "Líder :" en las primeras 10 filas
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const row = rows[i] || [];
    const c0 = String(row[0] || '').trim().toLowerCase();
    if (c0.startsWith('líder') || c0.startsWith('lider')) {
      // El nombre del líder suele estar en la col 2 (o primera celda texto luego del número)
      for (let j = 1; j < row.length; j++) {
        const val = String(row[j] || '').trim();
        if (val && isNaN(Number(val)) && !/l[ií]der\s+de/i.test(val)) {
          nombreLider = val.toUpperCase();
          break;
        }
      }
      break;
    }
  }

  if (!nombreLider) return null; // No es un archivo de Líder (ej. es Resúmen Distribuidor)

  // 2. Buscar cabecera "N° Cli." / "Cliente"
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const row = rows[i] || [];
    const joined = row.map(c => String(c || '').trim().toLowerCase()).join('|');
    if (joined.includes('cli.') && joined.includes('cliente')) {
      headerCliRow = i;
      row.forEach((cell, idx) => {
        const s = String(cell || '').trim().toLowerCase();
        if (s.includes('cli.')) colMap.nroCli = idx;
        if (s === 'cliente') colMap.cliente = idx;
      });
      // La fila siguiente suele tener Falt., U. Ped, P.V.P., Extras
      const nextRow = rows[i + 1] || [];
      nextRow.forEach((cell, idx) => {
        const s = String(cell || '').trim().toLowerCase();
        if (s === 'falt.' || s === 'falt') colMap.falt = idx;
        if (s === 'u. ped' || s === 'u.ped') colMap.uPed = idx;
        if (s === 'p.v.p.' || s === 'pvp') colMap.pvp = idx;
        if (s === 'extras') colMap.extras = idx;
      });
      break;
    }
  }

  if (headerCliRow === -1 || colMap.uPed === -1 || colMap.pvp === -1) {
    return null;
  }

  // 3. Extraer filas de clientes
  const pedidos = [];
  for (let i = headerCliRow + 2; i < rows.length; i++) {
    const row = rows[i] || [];
    const rawNro = row[colMap.nroCli];
    const rawNombre = String(row[colMap.cliente] || '').trim();

    // Cortar si llegamos a Totales o sección vacía/resumen
    if (rawNro === '' || rawNro === null || rawNro === undefined) {
      if (pedidos.length > 0) break;
      continue;
    }
    const nroCliente = parseInt(String(rawNro).trim(), 10);
    if (isNaN(nroCliente) || !rawNombre) {
      if (pedidos.length > 0) break;
      continue;
    }

    pedidos.push({
      nro_cliente: nroCliente,
      nombre: rawNombre.replace(/\s+/g, ' ').toUpperCase(),
      ud_pedidas: toInt(row[colMap.uPed], 0),
      faltantes: colMap.falt !== -1 ? toInt(row[colMap.falt], 0) : 0,
      pvp: toNum(row[colMap.pvp], 0),
      extras: colMap.extras !== -1 ? toNum(row[colMap.extras], 0) : 0,
      nombre_lider: nombreLider,
      observaciones: ''
    });
  }

  return { nombreLider, pedidos };
}

async function importarPedidosCampana(campanaArg = '1126') {
  const campana = String(campanaArg).toUpperCase().trim().replace(/^C/, '');
  const folderPath = path.join(MINIPEDIDO_BASE_DIR, campana);

  if (!fs.existsSync(folderPath)) {
    throw new Error(`No existe la carpeta de campaña: ${folderPath}`);
  }

  // Asegurar restricción única para evitar duplicados al re-importar
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'uq_pedidos_campana_cliente_lider'
      ) THEN
        ALTER TABLE pedidos.pedidos
          ADD CONSTRAINT uq_pedidos_campana_cliente_lider UNIQUE (campana, nro_cliente, nombre_lider);
      END IF;
    END $$;
  `);

  const files = fs.readdirSync(folderPath).filter(f => /\.(xls|xlsx)$/i.test(f));
  console.log(`Carpeta: ${folderPath}`);
  console.log(`Archivos Excel encontrados: ${files.length}\n`);

  let totalInsertados = 0;
  let totalActualizados = 0;

  for (const file of files) {
    const fullPath = path.join(folderPath, file);
    const wb = XLSX.readFile(fullPath);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });

    const parsed = parseLiderSheet(rows);
    if (!parsed) {
      console.log(`⏭️  ${file}: omitido (no tiene formato de Resúmen de Líder)`);
      continue;
    }

    let ins = 0;
    let upd = 0;
    for (const p of parsed.pedidos) {
      const res = await pool.query(
        `INSERT INTO pedidos.pedidos (
          campana, nro_cliente, nombre, ud_pedidas, faltantes, pvp, extras, nombre_lider, observaciones, estado
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'activo')
        ON CONFLICT (campana, nro_cliente, nombre_lider) DO UPDATE SET
          nombre = EXCLUDED.nombre,
          ud_pedidas = EXCLUDED.ud_pedidas,
          faltantes = EXCLUDED.faltantes,
          pvp = EXCLUDED.pvp,
          extras = EXCLUDED.extras
        RETURNING (xmax = 0) AS es_insert;`,
        [campana, p.nro_cliente, p.nombre, p.ud_pedidas, p.faltantes, p.pvp, p.extras, p.nombre_lider, p.observaciones]
      );
      if (res.rows[0].es_insert) ins++;
      else upd++;
    }

    totalInsertados += ins;
    totalActualizados += upd;
    console.log(`✅ ${file} | Líder: ${parsed.nombreLider} | ${parsed.pedidos.length} pedidos (${ins} nuevos, ${upd} actualizados)`);
  }

  console.log(`\n--- Resumen Campaña ${campana} ---`);
  console.log(`Total insertados:   ${totalInsertados}`);
  console.log(`Total actualizados: ${totalActualizados}`);
  return { campana, totalInsertados, totalActualizados };
}

if (require.main === module) {
  const campana = process.argv[2] || '1126';
  importarPedidosCampana(campana)
    .then(() => pool.end())
    .catch(err => {
      console.error('Error:', err.message);
      pool.end();
      process.exit(1);
    });
}

module.exports = { importarPedidosCampana, MINIPEDIDO_BASE_DIR };

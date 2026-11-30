const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'IJVE9800',
  database: process.env.DB_NAME || 'comprobantes_db'
});

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('--- Conectando a PostgreSQL (comprobantes_db) ---');

    await client.query(`
      CREATE TABLE IF NOT EXISTS clientes (
        id SERIAL PRIMARY KEY,
        nombre VARCHAR(255) NOT NULL UNIQUE,
        dni VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes (nombre);

      CREATE TABLE IF NOT EXISTS lideres (
        id SERIAL PRIMARY KEY,
        nombre VARCHAR(255) NOT NULL UNIQUE,
        activo BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS destinos (
        id SERIAL PRIMARY KEY,
        nombre VARCHAR(100) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS registros_manuales (
        id SERIAL PRIMARY KEY,
        campana VARCHAR(50) NOT NULL,
        fecha DATE NOT NULL,
        nombre VARCHAR(255) NOT NULL,
        importe NUMERIC(12, 2) NOT NULL,
        destino VARCHAR(100) NOT NULL,
        lider VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS registros_subidos (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(500) NOT NULL UNIQUE,
        campana VARCHAR(50),
        monto NUMERIC(12, 2),
        destinatario VARCHAR(100),
        fecha_subida TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        subido_por VARCHAR(100),
        dni_usuario VARCHAR(50),
        codigo_referencia VARCHAR(150),
        data JSONB
      );

      CREATE TABLE IF NOT EXISTS destinatarios_cache (
        filename VARCHAR(500) PRIMARY KEY,
        destinatario VARCHAR(100),
        origen VARCHAR(100),
        monto_doc NUMERIC(12, 2),
        codigo_referencia VARCHAR(150),
        fecha VARCHAR(50),
        realiza VARCHAR(255),
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✓ Tablas creadas/verificadas en PostgreSQL.');

    // 1. Clientes
    const clientesPath = path.join(__dirname, 'clientes.json');
    if (fs.existsSync(clientesPath)) {
      const cls = JSON.parse(fs.readFileSync(clientesPath, 'utf-8'));
      for (const c of cls) {
        await client.query(
          `INSERT INTO clientes (nombre, dni) VALUES ($1, $2) ON CONFLICT (nombre) DO UPDATE SET dni = EXCLUDED.dni`,
          [c.nombre.toUpperCase().trim(), c.dni || '']
        );
      }
      console.log(`✓ ${cls.length} clientes migrados a PostgreSQL.`);
    }

    // 2. Líderes
    const lideresPath = path.join(__dirname, 'lideres.json');
    if (fs.existsSync(lideresPath)) {
      const lids = JSON.parse(fs.readFileSync(lideresPath, 'utf-8'));
      for (const l of lids) {
        await client.query(
          `INSERT INTO lideres (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING`,
          [l.nombre.toUpperCase().trim()]
        );
      }
      console.log(`✓ ${lids.length} líderes migrados a PostgreSQL.`);
    }

    // 3. Destinos
    const destinosPath = path.join(__dirname, 'destinos.json');
    if (fs.existsSync(destinosPath)) {
      const dests = JSON.parse(fs.readFileSync(destinosPath, 'utf-8'));
      for (const d of dests) {
        await client.query(
          `INSERT INTO destinos (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING`,
          [d.nombre.trim()]
        );
      }
      console.log(`✓ ${dests.length} destinos migrados a PostgreSQL.`);
    }

    // 4. Registros manuales
    const regManPath = path.join(__dirname, 'registros_manuales.json');
    if (fs.existsSync(regManPath)) {
      try {
        const regs = JSON.parse(fs.readFileSync(regManPath, 'utf-8'));
        if (Array.isArray(regs)) {
          for (const r of regs) {
            await client.query(
              `INSERT INTO registros_manuales (campana, fecha, nombre, importe, destino, lider, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [r.campana, r.fecha, r.nombre, r.importe, r.destino, r.lider, r.timestamp ? new Date(r.timestamp) : new Date()]
            );
          }
          console.log(`✓ ${regs.length} registros manuales migrados.`);
        }
      } catch (e) {}
    }

    // 5. Destinatarios cache
    const cachePath = path.join(__dirname, 'destinatarios_cache.json');
    if (fs.existsSync(cachePath)) {
      const cache = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
      const entries = Object.entries(cache);
      for (const [fn, v] of entries) {
        await client.query(
          `INSERT INTO destinatarios_cache (filename, destinatario, origen, monto_doc, codigo_referencia, fecha, realiza)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (filename) DO UPDATE SET
             destinatario = EXCLUDED.destinatario,
             origen = EXCLUDED.origen,
             monto_doc = EXCLUDED.monto_doc,
             codigo_referencia = EXCLUDED.codigo_referencia,
             fecha = EXCLUDED.fecha,
             realiza = EXCLUDED.realiza,
             updated_at = CURRENT_TIMESTAMP`,
          [fn, v.destinatario || null, v.origen || null, v.montoDoc || null, v.codigoReferencia || null, v.fecha || null, v.realiza || null]
        );
      }
      console.log(`✓ ${entries.length} registros de caché migrados a PostgreSQL.`);
    }

    // 6. Registros subidos
    const subidosPath = path.join(__dirname, 'registro_subidos.json');
    if (fs.existsSync(subidosPath)) {
      const subidos = JSON.parse(fs.readFileSync(subidosPath, 'utf-8'));
      const entries = Object.entries(subidos);
      for (const [fn, v] of entries) {
        await client.query(
          `INSERT INTO registros_subidos (filename, campana, monto, destinatario, fecha_subida, subido_por, dni_usuario, codigo_referencia, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (filename) DO UPDATE SET
             campana = EXCLUDED.campana,
             monto = EXCLUDED.monto,
             destinatario = EXCLUDED.destinatario,
             subido_por = EXCLUDED.subido_por,
             data = EXCLUDED.data`,
          [
            fn,
            v.campana || null,
            v.monto || null,
            v.destinatario || null,
            v.fechaSubida ? new Date(v.fechaSubida) : new Date(),
            v.subidoPor || null,
            v.dniUsuario || null,
            v.codigoReferencia || null,
            JSON.stringify(v)
          ]
        );
      }
      console.log(`✓ ${entries.length} registros subidos migrados a PostgreSQL.`);
    }

    const cCount = await client.query('SELECT count(*) FROM clientes');
    const lCount = await client.query('SELECT count(*) FROM lideres');
    console.log(`=== MIGRACIÓN FINALIZADA ===`);
    console.log(`Total Clientes en PostgreSQL: ${cCount.rows[0].count}`);
    console.log(`Total Líderes en PostgreSQL: ${lCount.rows[0].count}`);

  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(err => {
  console.error('Error durante la migración:', err);
  process.exit(1);
});

const db = require('./db.js');

async function setup() {
  try {
    await db.query(`CREATE SCHEMA IF NOT EXISTS pedidos;`);

    await db.query(`
      CREATE TABLE IF NOT EXISTS pedidos.borradores (
        id_borrador SERIAL PRIMARY KEY,
        id_usuario INTEGER,
        usuario_nombre VARCHAR(120),
        cliente VARCHAR(200) NOT NULL,
        campana VARCHAR(50) NOT NULL,
        datos JSONB NOT NULL DEFAULT '[]'::jsonb,
        estado VARCHAR(20) NOT NULL DEFAULT 'activo',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_borradores_cliente_campana
      ON pedidos.borradores (cliente, campana);
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS pedidos.borradores_log (
        id_log SERIAL PRIMARY KEY,
        id_borrador INTEGER NOT NULL REFERENCES pedidos.borradores(id_borrador) ON DELETE CASCADE,
        id_usuario INTEGER,
        datos JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS pedidos.catalogo (
        id_producto SERIAL PRIMARY KEY,
        codigo VARCHAR(60) NOT NULL UNIQUE,
        descripcion VARCHAR(255) NOT NULL DEFAULT '',
        precio NUMERIC(12, 2) NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    console.log('Tablas pedidos.borradores, pedidos.borradores_log y pedidos.catalogo listas.');
    process.exit(0);
  } catch (err) {
    console.error('Error creando tablas de borradores:', err);
    process.exit(1);
  }
}

setup();

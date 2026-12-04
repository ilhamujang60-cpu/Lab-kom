const { Pool } = require('pg');
require('dotenv').config();

const isProduction =
  process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

const useSSL =
  process.env.DB_SSL === 'true' ||
  isProduction ||
  Boolean(process.env.DATABASE_URL?.includes('supabase'));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSSL ? { rejectUnauthorized: false } : false,
  max: isProduction ? 3 : 10,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
});

const testConnection = async () => {
  try {
    const client = await pool.connect();
    console.log('Koneksi ke PostgreSQL berhasil.');
    client.release();
  } catch (error) {
    console.error('Gagal terhubung ke PostgreSQL:', error.message);
    if (!process.env.VERCEL) {
      process.exit(1);
    }
  }
};

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
  testConnection,
};
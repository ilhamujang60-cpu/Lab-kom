require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('../src/config/database');

async function seedUsers() {
  try {
    const adminHash = await bcrypt.hash('admin12345', 10);
    const mhsHash = await bcrypt.hash('mhs12345', 10);

    // password_hash untuk akun Admin
    await db.query(
      `UPDATE users
       SET password_hash = $1
       WHERE email = $2`,
      [adminHash, 'uhardstyle@gmail.com']
    );

    // akun uji coba Mahasiswa
    await db.query(
      `INSERT INTO users (nama_lengkap, email, nim_nip, password_hash, role)
       VALUES ($1, $2, $3, $4, 'member')
       ON CONFLICT (nim_nip) DO UPDATE
       SET password_hash = EXCLUDED.password_hash`,
      ['Ilham', 'ilham@kampus.ac.id', '240111335', mhsHash]
    );

    console.log('Password hash Admin dan akun Mahasiswa uji coba berhasil disimpan.');
  } catch (err) {
    console.error('Gagal menjalankan seed:', err.message);
  } finally {
    process.exit(0);
  }
}

seedUsers();
const db = require('../config/database');

// Mengambil daftar ruang lab beserta kondisi PC aktif/rusak
const getLabs = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM labs ORDER BY id ASC');
    return res.status(200).json({ status: 'success', data: result.rows });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// Menggabungkan jadwal kuliah tetap dan reservasi aktif untuk kalender terpadu
const getCalendarData = async (req, res) => {
  const { lab_id } = req.query;

  try {
    const params = [];
    let labFilter = '';
    if (lab_id) {
      params.push(lab_id);
      labFilter = 'WHERE s.lab_id = $1';
    }

    const regularSchedules = await db.query(
      `SELECT s.id, s.lab_id, l.nama_lab, s.hari, s.jam_mulai, s.jam_selesai,
              s.mata_kuliah, s.dosen_pengampu, 'kuliah_tetap' AS kategori
       FROM schedules s
       JOIN labs l ON s.lab_id = l.id
       ${labFilter}
       ORDER BY s.jam_mulai ASC`,
      params
    );

    const bookingFilter = lab_id ? 'AND b.lab_id = $1' : '';
    const activeBookings = await db.query(
      `SELECT b.id, b.lab_id, l.nama_lab, b.tanggal_pinjam, b.jam_mulai, b.jam_selesai,
              b.keperluan, b.status, u.nama_lengkap AS peminjam, 'reservasi' AS kategori
       FROM bookings b
       JOIN labs l ON b.lab_id = l.id
       JOIN users u ON b.user_id = u.id
       WHERE b.status IN ('menunggu', 'disetujui')
         AND b.tanggal_pinjam >= CURRENT_DATE
         ${bookingFilter}
       ORDER BY b.tanggal_pinjam ASC, b.jam_mulai ASC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: {
        jadwal_kuliah: regularSchedules.rows,
        reservasi_aktif: activeBookings.rows,
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// Menambah blok jadwal kuliah tetap (Khusus Admin)
const createSchedule = async (req, res) => {
  const { lab_id, hari, jam_mulai, jam_selesai, mata_kuliah, dosen_pengampu } = req.body;

  if (!lab_id || !hari || !jam_mulai || !jam_selesai || !mata_kuliah || !dosen_pengampu) {
    return res.status(400).json({ status: 'error', message: 'Seluruh kolom jadwal wajib diisi.' });
  }

  try {
    const result = await db.query(
      `INSERT INTO schedules (lab_id, hari, jam_mulai, jam_selesai, mata_kuliah, dosen_pengampu)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [lab_id, hari, jam_mulai, jam_selesai, mata_kuliah, dosen_pengampu]
    );
    return res.status(201).json({ status: 'success', data: result.rows[0] });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// Menghapus jadwal kuliah tetap (Khusus Admin)
const deleteSchedule = async (req, res) => {
  try {
    await db.query('DELETE FROM schedules WHERE id = $1', [req.params.id]);
    return res.status(200).json({ status: 'success', message: 'Jadwal kuliah berhasil dihapus.' });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

module.exports = { getLabs, getCalendarData, createSchedule, deleteSchedule };
const nodemailer = require('nodemailer');
const db = require('../config/database');

const NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

// Konfigurasi pengirim email notifikasi (jika kredensial SMTP sudah diisi)
const sendStatusEmail = async (toEmail, namaPeminjam, namaLab, tanggal, jamMulai, jamSelesai, status, alasan) => {
  if (!process.env.SMTP_EMAIL || !process.env.SMTP_APP_PASSWORD || process.env.SMTP_APP_PASSWORD.includes('xxxx')) {
    return; // Lewati pengiriman email jika SMTP belum dikonfigurasi
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.SMTP_EMAIL,
      pass: process.env.SMTP_APP_PASSWORD,
    },
  });

  const statusLabel = status === 'disetujui' ? 'DISETUJUI' : 'DITOLAK';
  const catatan = status === 'ditolak' && alasan ? `<p><strong>Alasan Penolakan:</strong> ${alasan}</p>` : '';

  await transporter.sendMail({
    from: `"UPT Laboratorium Komputer" <${process.env.SMTP_EMAIL}>`,
    to: toEmail,
    subject: `[Reservasi Lab] Pengajuan Peminjaman ${namaLab} ${statusLabel}`,
    html: `
      <h3>Halo, ${namaPeminjam}</h3>
      <p>Pengajuan peminjaman ruang laboratorium Anda telah diverifikasi dengan status: <strong>${statusLabel}</strong>.</p>
      <ul>
        <li><strong>Ruangan:</strong> ${namaLab}</li>
        <li><strong>Tanggal:</strong> ${tanggal}</li>
        <li><strong>Waktu:</strong> ${jamMulai} - ${jamSelesai}</li>
      </ul>
      ${catatan}
      <p>Terima kasih.</p>
    `,
  });
};

// 1. Ajukan Peminjaman Baru (Single Simple Form + Cek Bentrok Otomatis)
const createBooking = async (req, res) => {
  const { lab_id, tanggal_pinjam, jam_mulai, jam_selesai, keperluan, setuju_tata_tertib } = req.body;
  const userId = req.user.id;

  if (!lab_id || !tanggal_pinjam || !jam_mulai || !jam_selesai || !keperluan) {
    return res.status(400).json({ status: 'error', message: 'Semua kolom formulir peminjaman wajib diisi.' });
  }

  if (setuju_tata_tertib !== 'true' && setuju_tata_tertib !== true) {
    return res.status(400).json({ status: 'error', message: 'Anda wajib menyetujui tata tertib laboratorium.' });
  }

  if (!req.file) {
    return res.status(400).json({ status: 'error', message: 'Berkas surat pengantar wajib diunggah.' });
  }

  if (jam_selesai <= jam_mulai) {
    return res.status(400).json({ status: 'error', message: 'Jam selesai harus lebih akhir daripada jam mulai.' });
  }

  try {
    // Cek apakah ruangan dalam status perbaikan
    const labCheck = await db.query('SELECT status_lab, nama_lab FROM labs WHERE id = $1', [lab_id]);
    if (labCheck.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Ruang laboratorium tidak ditemukan.' });
    }
    if (labCheck.rows[0].status_lab === 'perbaikan') {
      return res.status(409).json({ status: 'error', message: `${labCheck.rows[0].nama_lab} sedang dalam perbaikan.` });
    }

    // Cek bentrok dengan jadwal kuliah reguler pada hari tersebut
    const dateObj = new Date(`${tanggal_pinjam}T00:00:00`);
    const hariIni = NAMA_HARI[dateObj.getDay()];

    const conflictSchedule = await db.query(
      `SELECT mata_kuliah, jam_mulai, jam_selesai FROM schedules
       WHERE lab_id = $1 AND hari = $2
         AND ($3 < jam_selesai AND $4 > jam_mulai)`,
      [lab_id, hariIni, jam_mulai, jam_selesai]
    );

    if (conflictSchedule.rows.length > 0) {
      const bentrok = conflictSchedule.rows[0];
      return res.status(409).json({
        status: 'error',
        message: `Jadwal bentrok dengan kuliah ${bentrok.mata_kuliah} (${bentrok.jam_mulai} - ${bentrok.jam_selesai}).`,
      });
    }

    // Cek bentrok dengan peminjaman lain yang berstatus menunggu atau disetujui
    const conflictBooking = await db.query(
      `SELECT jam_mulai, jam_selesai FROM bookings
       WHERE lab_id = $1 AND tanggal_pinjam = $2
         AND status IN ('menunggu', 'disetujui')
         AND ($3 < jam_selesai AND $4 > jam_mulai)`,
      [lab_id, tanggal_pinjam, jam_mulai, jam_selesai]
    );

    if (conflictBooking.rows.length > 0) {
      const bentrok = conflictBooking.rows[0];
      return res.status(409).json({
        status: 'error',
        message: `Slot waktu sudah dipesan pada pukul ${bentrok.jam_mulai} - ${bentrok.jam_selesai}.`,
      });
    }

    const filePath = `/uploads/${req.file.filename}`;
    const inserted = await db.query(
      `INSERT INTO bookings (user_id, lab_id, tanggal_pinjam, jam_mulai, jam_selesai, keperluan, file_surat_pengantar, setuju_tata_tertib)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       RETURNING *`,
      [userId, lab_id, tanggal_pinjam, jam_mulai, jam_selesai, keperluan, filePath]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan Admin.',
      data: inserted.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 2. Riwayat & Pelacakan Status Milik Peminjam (UC-05)
const getMyBookings = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT b.*, l.nama_lab, l.kode_lab
       FROM bookings b
       JOIN labs l ON b.lab_id = l.id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC`,
      [req.user.id]
    );
    return res.status(200).json({ status: 'success', data: result.rows });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 3. Pembatalan Reservasi Mandiri oleh Peminjam (UC-06)
const cancelBooking = async (req, res) => {
  try {
    const check = await db.query(
      'SELECT * FROM bookings WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );

    if (check.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Data peminjaman tidak ditemukan.' });
    }

    const booking = check.rows[0];
    if (!['menunggu', 'disetujui'].includes(booking.status)) {
      return res.status(400).json({ status: 'error', message: 'Peminjaman ini tidak dapat dibatalkan lagi.' });
    }

    const updated = await db.query(
      `UPDATE bookings SET status = 'dibatalkan' WHERE id = $1 RETURNING *`,
      [req.params.id]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Reservasi berhasil dibatalkan.',
      data: updated.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 4. Daftar Semua Pengajuan untuk Dasbor Admin
const getAllBookings = async (req, res) => {
  const { status } = req.query;
  try {
    const params = [];
    let filter = '';
    if (status) {
      params.push(status);
      filter = 'WHERE b.status = $1';
    }

    const result = await db.query(
      `SELECT b.*, l.nama_lab, u.nama_lengkap AS nama_peminjam, u.nim_nip, u.email AS email_peminjam
       FROM bookings b
       JOIN labs l ON b.lab_id = l.id
       JOIN users u ON b.user_id = u.id
       ${filter}
       ORDER BY b.created_at DESC`,
      params
    );
    return res.status(200).json({ status: 'success', data: result.rows });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 5. Verifikasi Pengajuan oleh Admin (Setujui / Tolak + Email Notifikasi)
const verifyBooking = async (req, res) => {
  const { status, alasan_penolakan } = req.body;
  if (!['disetujui', 'ditolak'].includes(status)) {
    return res.status(400).json({ status: 'error', message: 'Status verifikasi harus disetujui atau ditolak.' });
  }

  try {
    const updated = await db.query(
      `UPDATE bookings
       SET status = $1, alasan_penolakan = $2, admin_id = $3
       WHERE id = $4
       RETURNING *`,
      [status, status === 'ditolak' ? alasan_penolakan || 'Tidak memenuhi syarat' : null, req.user.id, req.params.id]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Pengajuan peminjaman tidak ditemukan.' });
    }

    // Ambil detail user dan lab untuk pengiriman email notifikasi
    const detail = await db.query(
      `SELECT b.tanggal_pinjam, b.jam_mulai, b.jam_selesai, u.email, u.nama_lengkap, l.nama_lab
       FROM bookings b
       JOIN users u ON b.user_id = u.id
       JOIN labs l ON b.lab_id = l.id
       WHERE b.id = $1`,
      [req.params.id]
    );

    if (detail.rows.length > 0) {
      const d = detail.rows[0];
      sendStatusEmail(d.email, d.nama_lengkap, d.nama_lab, d.tanggal_pinjam, d.jam_mulai, d.jam_selesai, status, alasan_penolakan)
        .catch((err) => console.error('Gagal mengirim email notifikasi:', err.message));
    }

    return res.status(200).json({
      status: 'success',
      message: `Pengajuan berhasil ${status}.`,
      data: updated.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

module.exports = { createBooking, getMyBookings, cancelBooking, getAllBookings, verifyBooking };
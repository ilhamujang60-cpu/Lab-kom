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

// 1. Ajukan Peminjaman Baru (Kompatibel FormData & JSON + Serverless Vercel)
const createBooking = async (req, res) => {
  const labId = req.body.lab_id || req.body.room_id;
  const tanggalPinjam = String(req.body.tanggal_pinjam || req.body.tanggal || '').slice(0, 10);
  const jamMulai = String(req.body.jam_mulai || '').slice(0, 5);
  const jamSelesai = String(req.body.jam_selesai || '').slice(0, 5);
  const keperluan = String(req.body.keperluan || '').trim();
  const setujuTataTertib = req.body.setuju_tata_tertib;
  const userId = req.user.id;

  if (!labId || !tanggalPinjam || !jamMulai || !jamSelesai || !keperluan) {
    return res.status(400).json({ status: 'error', message: 'Semua kolom formulir peminjaman wajib diisi.' });
  }

  if (setujuTataTertib === false || setujuTataTertib === 'false' || setujuTataTertib === '0') {
    return res.status(400).json({ status: 'error', message: 'Anda wajib menyetujui tata tertib laboratorium.' });
  }

  if (jamSelesai <= jamMulai) {
    return res.status(400).json({ status: 'error', message: 'Jam selesai harus lebih akhir daripada jam mulai.' });
  }

  // Tangani file upload baik diskStorage, memoryStorage (Vercel), maupun nama file teks
  let filePath = 'Surat_pengantar.pdf';
  if (req.file) {
    const savedName = req.file.filename || `${Date.now()}-${req.file.originalname || 'surat_pengantar.pdf'}`;
    filePath = `/uploads/${savedName}`;
  } else if (req.body.surat_pengantar || req.body.file_surat_pengantar) {
    filePath = String(req.body.surat_pengantar || req.body.file_surat_pengantar).trim();
  }

  try {
    // Cek apakah ruangan dalam status perbaikan
    const labCheck = await db.query('SELECT status_lab, nama_lab FROM labs WHERE id = $1', [labId]);
    if (labCheck.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Ruang laboratorium tidak ditemukan.' });
    }
    if (['perbaikan', 'nonaktif'].includes(String(labCheck.rows[0].status_lab || '').toLowerCase())) {
      return res.status(409).json({ status: 'error', message: `${labCheck.rows[0].nama_lab} sedang dalam perbaikan.` });
    }

    // Cek bentrok dengan jadwal kuliah reguler pada hari tersebut
    const dateObj = new Date(`${tanggalPinjam}T00:00:00`);
    const hariIni = NAMA_HARI[dateObj.getDay()];

    const conflictSchedule = await db.query(
      `SELECT mata_kuliah, jam_mulai, jam_selesai FROM schedules
       WHERE lab_id = $1 AND hari = $2
         AND ($3 < jam_selesai AND $4 > jam_mulai)`,
      [labId, hariIni, jamMulai, jamSelesai]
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
      [labId, tanggalPinjam, jamMulai, jamSelesai]
    );

    if (conflictBooking.rows.length > 0) {
      const bentrok = conflictBooking.rows[0];
      return res.status(409).json({
        status: 'error',
        message: `Slot waktu sudah dipesan pada pukul ${bentrok.jam_mulai} - ${bentrok.jam_selesai}.`,
      });
    }

    const inserted = await db.query(
      `INSERT INTO bookings (user_id, lab_id, tanggal_pinjam, jam_mulai, jam_selesai, keperluan, file_surat_pengantar, setuju_tata_tertib)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       RETURNING *`,
      [userId, labId, tanggalPinjam, jamMulai, jamSelesai, keperluan, filePath]
    );

    const created = inserted.rows[0];
    const userRes = await db.query(
      'SELECT nama_lengkap, nim_nip, email FROM users WHERE id = $1',
      [userId]
    );
    const userRow = userRes.rows[0] || {};

    return res.status(201).json({
      status: 'success',
      message: 'Pengajuan peminjaman berhasil dikirim dan menunggu persetujuan Admin.',
      data: {
        ...created,
        nama_lab: labCheck.rows[0].nama_lab,
        nama_ruangan: labCheck.rows[0].nama_lab,
        nama_peminjam: userRow.nama_lengkap || req.user.email,
        nim_nip: userRow.nim_nip || '-',
        email: userRow.email || req.user.email,
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 2. Riwayat & Pelacakan Status Milik Peminjam (UC-05)
const getMyBookings = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT b.*,
              l.nama_lab,
              l.nama_lab AS nama_ruangan,
              l.kode_lab,
              u.nama_lengkap AS nama_peminjam,
              u.nim_nip,
              u.email,
              b.alasan_penolakan AS catatan_admin
       FROM bookings b
       JOIN labs l ON b.lab_id = l.id
       JOIN users u ON b.user_id = u.id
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
  const bookingId = parseInt(req.params.id, 10);
  if (Number.isNaN(bookingId)) {
    return res.status(400).json({ status: 'error', message: 'ID peminjaman tidak valid.' });
  }

  try {
    const check = await db.query(
      'SELECT * FROM bookings WHERE id = $1 AND user_id = $2',
      [bookingId, req.user.id]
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
      [bookingId]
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
      `SELECT b.*,
              l.nama_lab,
              l.nama_lab AS nama_ruangan,
              COALESCE(u.nama_lengkap, 'Member') AS nama_peminjam,
              COALESCE(u.nim_nip, '-') AS nim_nip,
              u.email AS email_peminjam,
              b.alasan_penolakan AS catatan_admin
       FROM bookings b
       LEFT JOIN labs l ON b.lab_id = l.id
       LEFT JOIN users u ON b.user_id = u.id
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
  const bookingId = parseInt(req.params.id, 10);
  if (Number.isNaN(bookingId)) {
    return res.status(400).json({ status: 'error', message: 'ID peminjaman tidak valid.' });
  }

  const rawStatus = String(req.body.status || '').toLowerCase().trim();
  const alasanPenolakan = req.body.alasan_penolakan || req.body.catatan_admin || '';

  let normalizedStatus = '';
  if (['disetujui', 'approved'].includes(rawStatus)) {
    normalizedStatus = 'disetujui';
  } else if (['ditolak', 'rejected'].includes(rawStatus)) {
    normalizedStatus = 'ditolak';
  } else {
    return res.status(400).json({ status: 'error', message: 'Status verifikasi harus disetujui atau ditolak.' });
  }

  try {
    const updated = await db.query(
      `UPDATE bookings
       SET status = $1, alasan_penolakan = $2, admin_id = $3
       WHERE id = $4
       RETURNING *`,
      [normalizedStatus, normalizedStatus === 'ditolak' ? alasanPenolakan || 'Tidak memenuhi syarat' : null, req.user.id, bookingId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Pengajuan peminjaman tidak ditemukan.' });
    }

    // Ambil detail user dan lab untuk pengiriman email notifikasi
    const detail = await db.query(
      `SELECT b.tanggal_pinjam, b.jam_mulai, b.jam_selesai, u.email, u.nama_lengkap, l.nama_lab
       FROM bookings b
       LEFT JOIN users u ON b.user_id = u.id
       LEFT JOIN labs l ON b.lab_id = l.id
       WHERE b.id = $1`,
      [bookingId]
    );

    if (detail.rows.length > 0 && detail.rows[0].email) {
      const d = detail.rows[0];
      sendStatusEmail(d.email, d.nama_lengkap, d.nama_lab, d.tanggal_pinjam, d.jam_mulai, d.jam_selesai, normalizedStatus, alasanPenolakan)
        .catch((err) => console.error('Gagal mengirim email notifikasi:', err.message));
    }

    return res.status(200).json({
      status: 'success',
      message: `Pengajuan berhasil ${normalizedStatus}.`,
      data: updated.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

module.exports = { createBooking, getMyBookings, cancelBooking, getAllBookings, verifyBooking };
const XLSX = require('xlsx');
const db = require('../config/database');

// 1. Kirim Laporan Kerusakan Unit PC (Member)
const createDeviceReport = async (req, res) => {
  const { lab_id, nomor_pc, deskripsi_kerusakan } = req.body;

  if (!lab_id || !nomor_pc || !deskripsi_kerusakan) {
    return res.status(400).json({ status: 'error', message: 'Ruang lab, nomor PC, dan deskripsi kerusakan wajib diisi.' });
  }

  try {
    const inserted = await db.query(
      `INSERT INTO device_reports (lab_id, user_id, nomor_pc, deskripsi_kerusakan)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [lab_id, req.user.id, nomor_pc.trim(), deskripsi_kerusakan.trim()]
    );

    // Kurangi 1 PC aktif dan tambah 1 PC rusak pada tabel labs
    await db.query(
      `UPDATE labs
       SET pc_aktif = GREATEST(pc_aktif - 1, 0),
           pc_rusak = LEAST(pc_rusak + 1, kapasitas_total)
       WHERE id = $1`,
      [lab_id]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Laporan kerusakan unit PC berhasil dikirim.',
      data: inserted.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 2. Daftar Laporan Kerusakan PC (Admin)
const getDeviceReports = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT r.*, l.nama_lab, u.nama_lengkap AS pelapor, u.nim_nip
       FROM device_reports r
       JOIN labs l ON r.lab_id = l.id
       JOIN users u ON r.user_id = u.id
       ORDER BY r.created_at DESC`
    );
    return res.status(200).json({ status: 'success', data: result.rows });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 3. Tandai Unit PC Sudah Diperbaiki (Admin)
const resolveDeviceReport = async (req, res) => {
  try {
    const check = await db.query('SELECT * FROM device_reports WHERE id = $1', [req.params.id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Laporan kerusakan tidak ditemukan.' });
    }

    const report = check.rows[0];
    if (report.status_perbaikan === 'diperbaiki') {
      return res.status(400).json({ status: 'error', message: 'Unit PC ini sudah ditandai selesai diperbaiki.' });
    }

    const updated = await db.query(
      `UPDATE device_reports SET status_perbaikan = 'diperbaiki' WHERE id = $1 RETURNING *`,
      [req.params.id]
    );

    await db.query(
      `UPDATE labs
       SET pc_aktif = LEAST(pc_aktif + 1, kapasitas_total),
           pc_rusak = GREATEST(pc_rusak - 1, 0)
       WHERE id = $1`,
      [report.lab_id]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Status unit PC diperbarui menjadi aktif kembali.',
      data: updated.rows[0],
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

// 4. Ekspor Laporan Peminjaman ke File Excel (.xlsx) (Admin)
const exportBookingsExcel = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT b.id AS "ID",
              u.nama_lengkap AS "Nama Peminjam",
              COALESCE(u.nim_nip, '-') AS "NIM / NIDN",
              u.email AS "Email",
              l.nama_lab AS "Laboratorium",
              TO_CHAR(b.tanggal_pinjam, 'YYYY-MM-DD') AS "Tanggal Pinjam",
              b.jam_mulai AS "Jam Mulai",
              b.jam_selesai AS "Jam Selesai",
              b.keperluan AS "Keperluan",
              UPPER(b.status) AS "Status"
       FROM bookings b
       JOIN users u ON b.user_id = u.id
       JOIN labs l ON b.lab_id = l.id
       ORDER BY b.tanggal_pinjam DESC, b.jam_mulai ASC`
    );

    const worksheet = XLSX.utils.json_to_sheet(result.rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Laporan Peminjaman');

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', 'attachment; filename="Laporan_Peminjaman_Lab.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

module.exports = { createDeviceReport, getDeviceReports, resolveDeviceReport, exportBookingsExcel };
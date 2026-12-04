-- Tabel Pengguna (Mendukung Login NIM/NIDN/Email + Password & Google Login)
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    nama_lengkap VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    nim_nip VARCHAR(30) UNIQUE,
    no_hp VARCHAR(25),
    prodi VARCHAR(100),
    password_hash TEXT,
    google_id VARCHAR(100) UNIQUE,
    avatar_url TEXT,
    role VARCHAR(15) NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'mahasiswa', 'dosen', 'admin')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Tabel Ruang Laboratorium 
CREATE TABLE IF NOT EXISTS labs (
    id SERIAL PRIMARY KEY,
    kode_lab VARCHAR(20) UNIQUE NOT NULL,
    nama_lab VARCHAR(100) NOT NULL,
    kapasitas_total INT NOT NULL CHECK (kapasitas_total > 0),
    pc_aktif INT NOT NULL CHECK (pc_aktif >= 0 AND pc_aktif <= kapasitas_total),
    pc_rusak INT NOT NULL DEFAULT 0 CHECK (pc_rusak >= 0),
    spesifikasi_hw TEXT NOT NULL,
    fasilitas TEXT NOT NULL,
    daftar_software TEXT NOT NULL,
    status_lab VARCHAR(20) NOT NULL DEFAULT 'tersedia' CHECK (status_lab IN ('tersedia', 'perbaikan'))
);

-- Tabel Jadwal Kuliah Reguler
CREATE TABLE IF NOT EXISTS schedules (
    id SERIAL PRIMARY KEY,
    lab_id INT NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
    hari VARCHAR(15) NOT NULL CHECK (hari IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu')),
    jam_mulai TIME NOT NULL,
    jam_selesai TIME NOT NULL,
    mata_kuliah VARCHAR(100) NOT NULL,
    dosen_pengampu VARCHAR(100) NOT NULL,
    CONSTRAINT chk_schedule_time CHECK (jam_selesai > jam_mulai)
);

-- Tabel Peminjaman Ruang Lab 
CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lab_id INT NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
    tanggal_pinjam DATE NOT NULL,
    jam_mulai TIME NOT NULL,
    jam_selesai TIME NOT NULL,
    keperluan TEXT NOT NULL,
    file_surat_pengantar TEXT NOT NULL,
    setuju_tata_tertib BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(20) NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
    alasan_penolakan TEXT,
    admin_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_booking_time CHECK (jam_selesai > jam_mulai)
);

-- Tabel Pelaporan Kerusakan Unit PC
CREATE TABLE IF NOT EXISTS device_reports (
    id SERIAL PRIMARY KEY,
    lab_id INT NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nomor_pc VARCHAR(20) NOT NULL,
    deskripsi_kerusakan TEXT NOT NULL,
    status_perbaikan VARCHAR(20) NOT NULL DEFAULT 'dilaporkan' CHECK (status_perbaikan IN ('dilaporkan', 'diperbaiki')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Indeks Pencarian Jadwal dan Deteksi Bentrok Waktu
CREATE INDEX IF NOT EXISTS idx_bookings_lab_date ON bookings(lab_id, tanggal_pinjam, status);
CREATE INDEX IF NOT EXISTS idx_schedules_lab_day ON schedules(lab_id, hari);

-- Aktifkan Row Level Security (RLS) agar API Publik Supabase Terlindungi
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_reports ENABLE ROW LEVEL SECURITY;

-- Data Awal 2 Ruang Lab Komputer Sesuai Kuesioner Admin UPT Lab Terpadu
INSERT INTO labs (kode_lab, nama_lab, kapasitas_total, pc_aktif, pc_rusak, spesifikasi_hw, fasilitas, daftar_software)
VALUES
    (
        'LAB-KOM-1',
        'Lab Komputer 1',
        31,
        30,
        1,
        'Windows 11, AMD Athlon Silver 3050U with Radeon Graphics, Jaringan LAN Aktif',
        'Proyektor / Smart TV, Whiteboard, AC, Stopkontak Tambahan',
        'VS Code, XAMPP, Node.js, PostgreSQL, Python, Microsoft Office'
    ),
    (
        'LAB-KOM-2',
        'Lab Komputer 2',
        24,
        24,
        0,
        'Windows 11, AMD Athlon Silver 3050U with Radeon Graphics, Jaringan LAN Aktif',
        'Proyektor / Smart TV, Whiteboard, AC, Stopkontak Tambahan',
        'VS Code, XAMPP, Node.js, PostgreSQL, Python, Microsoft Office'
    )
ON CONFLICT (kode_lab) DO NOTHING;

-- Data Awal Akun Kepala Lab 
INSERT INTO users (nama_lengkap, email, nim_nip, role)
VALUES ('Jum''atul Fitri, S.Kom, M.Kom', 'uhardstyle@gmail.com', '720819310801', 'admin')
ON CONFLICT (email) DO UPDATE
SET nama_lengkap = EXCLUDED.nama_lengkap,
    nim_nip = EXCLUDED.nim_nip,
    role = 'admin';
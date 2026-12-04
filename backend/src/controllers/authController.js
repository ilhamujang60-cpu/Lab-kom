const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const db = require('../config/database');

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signAppToken = (user, rememberMe = false) => {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: rememberMe ? '7d' : (process.env.JWT_EXPIRES_IN || '1d') }
  );
};

// 1. Login Menggunakan NIM / NIDN / NIP atau Email + Password
const loginManual = async (req, res) => {
  const { identifier, password, selectedRole, rememberMe } = req.body;

  if (!identifier || !password) {
    return res.status(400).json({
      status: 'error',
      message: 'NIM/Email dan password wajib diisi.',
    });
  }

  try {
    const result = await db.query(
      `SELECT id, nama_lengkap, email, nim_nip, no_hp, prodi, password_hash, role, avatar_url
       FROM users
       WHERE LOWER(email) = LOWER($1) OR nim_nip = $1`,
      [identifier.trim()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        status: 'error',
        message: 'Akun tidak ditemukan. Periksa kembali NIM atau Email Anda.',
      });
    }

    const user = result.rows[0];

    if (selectedRole) {
      const normalizedSelected = selectedRole === 'mahasiswa' ? 'member' : selectedRole;
      const normalizedUserRole = (user.role === 'mahasiswa' || user.role === 'dosen') ? 'member' : user.role;

      if (normalizedUserRole !== normalizedSelected) {
        const labelPeran = user.role === 'admin' ? 'Admin' : 'Mahasiswa';
        return res.status(403).json({
          status: 'error',
          message: `Akun ini terdaftar sebagai ${labelPeran}. Silakan pindah tab masuk yang sesuai.`,
        });
      }
    }

    if (!user.password_hash) {
      return res.status(400).json({
        status: 'error',
        message: 'Akun ini terhubung dengan Google. Silakan masuk menggunakan tombol Continue with Google.',
      });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({
        status: 'error',
        message: 'Password yang Anda masukkan salah.',
      });
    }

    const token = signAppToken(user, Boolean(rememberMe));
    delete user.password_hash;

    return res.status(200).json({
      status: 'success',
      token,
      user,
    });
  } catch (error) {
    console.error('Manual Login Error:', error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Terjadi kesalahan pada server saat memproses login.',
    });
  }
};

// 2. Login / Registrasi Otomatis Menggunakan Google Identity Services
const loginWithGoogle = async (req, res) => {
  const { credential } = req.body;

  if (!credential) {
    return res.status(400).json({
      status: 'error',
      message: 'Token kredensial Google tidak ditemukan.',
    });
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const { sub: googleId, email, name, picture } = ticket.getPayload();

    const existingUser = await db.query(
      'SELECT id, nama_lengkap, email, nim_nip, no_hp, prodi, role, avatar_url FROM users WHERE LOWER(email) = LOWER($1) OR google_id = $2',
      [email, googleId]
    );

    let user;
    if (existingUser.rows.length > 0) {
      user = existingUser.rows[0];
      await db.query(
        'UPDATE users SET google_id = $1, avatar_url = COALESCE($2, avatar_url) WHERE id = $3',
        [googleId, picture, user.id]
      );
      user.avatar_url = picture || user.avatar_url;
    } else {
      const inserted = await db.query(
        `INSERT INTO users (nama_lengkap, email, google_id, avatar_url, role)
         VALUES ($1, $2, $3, $4, 'member')
         RETURNING id, nama_lengkap, email, nim_nip, no_hp, prodi, role, avatar_url`,
        [name, email, googleId, picture]
      );
      user = inserted.rows[0];
    }

    const token = signAppToken(user, true);

    return res.status(200).json({
      status: 'success',
      token,
      user,
    });
  } catch (error) {
    console.error('Google Login Error:', error.message);
    return res.status(401).json({
      status: 'error',
      message: 'Verifikasi akun Google gagal atau sesi sudah kedaluwarsa.',
    });
  }
};

// 3. Registrasi Mandiri Akun Peminjam (Mahasiswa / Dosen)
const registerUser = async (req, res) => {
  const {
    nama,
    nama_lengkap,
    nim_nip,
    nim_nidn,
    no_hp,
    email,
    prodi,
    password,
  } = req.body;

  const namaFinal = String(nama_lengkap || nama || '').trim();
  const nimFinal = String(nim_nip || nim_nidn || '').trim();
  const emailFinal = String(email || '').trim().toLowerCase();
  const noHpFinal = String(no_hp || '').trim() || null;
  const prodiFinal = String(prodi || '').trim() || null;

  if (!namaFinal || !nimFinal || !emailFinal || !password) {
    return res.status(400).json({
      status: 'error',
      message: 'Nama lengkap, NIM/NIDN, email, dan password wajib diisi.',
    });
  }

  if (String(password).length < 6) {
    return res.status(400).json({
      status: 'error',
      message: 'Password minimal terdiri dari 6 karakter.',
    });
  }

  try {
    // Cek apakah email atau NIM/NIDN sudah terdaftar
    const existing = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) OR nim_nip = $2',
      [emailFinal, nimFinal]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: 'Email atau NIM/NIDN sudah terdaftar. Silakan langsung masuk.',
      });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    const inserted = await db.query(
      `INSERT INTO users (nama_lengkap, email, nim_nip, no_hp, prodi, password_hash, role)
       VALUES ($1, $2, $3, $4, $5, $6, 'member')
       RETURNING id, nama_lengkap, email, nim_nip, no_hp, prodi, role, avatar_url`,
      [namaFinal, emailFinal, nimFinal, noHpFinal, prodiFinal, passwordHash]
    );

    const newUser = inserted.rows[0];
    const token = signAppToken(newUser, false);

    return res.status(201).json({
      status: 'success',
      message: 'Registrasi berhasil.',
      token,
      user: newUser,
    });
  } catch (error) {
    console.error('Register Error:', error.message);
    return res.status(500).json({
      status: 'error',
      message: 'Terjadi kesalahan pada server saat mendaftarkan akun.',
    });
  }
};

module.exports = { loginManual, loginWithGoogle, registerUser };
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const { testConnection } = require('./config/database');
const { getLabs } = require('./controllers/scheduleController');
const authRoutes = require('./routes/authRoutes');
const scheduleRoutes = require('./routes/scheduleRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const reportRoutes = require('./routes/reportRoutes');

const app = express();
const PORT = process.env.PORT || 5000;
const isVercel = Boolean(process.env.VERCEL);

// Vercel hanya mengizinkan penulisan file sementara di direktori /tmp
const uploadsDir = isVercel
  ? path.join('/tmp', 'uploads')
  : path.join(__dirname, '../uploads');

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(uploadsDir));

const healthCheck = (req, res) => {
  res.json({
    status: 'success',
    message: 'API Sistem Peminjaman Ruang Laboratorium Komputer aktif.',
  });
};

app.get('/', healthCheck);
app.get('/api', healthCheck);

app.use('/api/auth', authRoutes);
app.use('/api/schedules', scheduleRoutes);
app.get('/api/rooms', getLabs);
app.use('/api/bookings', bookingRoutes);
app.use('/api/reports', reportRoutes);

const startServer = async () => {
  await testConnection();
  app.listen(PORT, () => {
    console.log(`Server berjalan pada http://localhost:${PORT}`);
  });
};

// Jalankan listener hanya saat dieksekusi langsung di lokal
if (require.main === module) {
  startServer();
}

module.exports = app;
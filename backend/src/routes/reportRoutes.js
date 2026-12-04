const express = require('express');
const router = express.Router();
const {
  createDeviceReport,
  getDeviceReports,
  resolveDeviceReport,
  exportBookingsExcel,
} = require('../controllers/reportController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.post('/devices', verifyToken, createDeviceReport);
router.get('/devices', verifyToken, isAdmin, getDeviceReports);
router.patch('/devices/:id/resolve', verifyToken, isAdmin, resolveDeviceReport);
router.get('/export', verifyToken, isAdmin, exportBookingsExcel);

module.exports = router;
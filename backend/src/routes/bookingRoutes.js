const express = require('express');
const router = express.Router();
const {
  createBooking,
  getMyBookings,
  cancelBooking,
  getAllBookings,
  verifyBooking,
} = require('../controllers/bookingController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');
const { uploadSurat } = require('../middleware/uploadMiddleware');

router.post('/', verifyToken, uploadSurat.single('surat_pengantar'), createBooking);
router.get('/my', verifyToken, getMyBookings);
router.patch('/:id/cancel', verifyToken, cancelBooking);
router.get('/', verifyToken, isAdmin, getAllBookings);
router.patch('/:id/verify', verifyToken, isAdmin, verifyBooking);

module.exports = router;

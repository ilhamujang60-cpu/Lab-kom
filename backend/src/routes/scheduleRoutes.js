const express = require('express');
const router = express.Router();
const { getLabs, getCalendarData, createSchedule, deleteSchedule } = require('../controllers/scheduleController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.get('/labs', getLabs);
router.get('/calendar', getCalendarData);
router.post('/', verifyToken, isAdmin, createSchedule);
router.delete('/:id', verifyToken, isAdmin, deleteSchedule);

module.exports = router;
const express = require('express');
const router = express.Router();
const { loginManual, loginWithGoogle, registerUser } = require('../controllers/authController');

router.post('/login', loginManual);
router.post('/google', loginWithGoogle);
router.post('/register', registerUser);

module.exports = router;
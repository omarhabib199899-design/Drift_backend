const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middlewares/auth');
const {
  getUsers,
  createResortAdmin,
  resendInvite,
  toggleUserActive,
  getDashboardStats,
} = require('../controllers/adminController');

// All admin routes require super_admin role
router.use(protect, authorize('super_admin'));

router.get('/dashboard', getDashboardStats);
router.get('/users', getUsers);
router.post('/users/create-resort-admin', createResortAdmin);
router.post('/users/:id/resend-invite', resendInvite);
router.put('/users/:id/toggle', toggleUserActive);

module.exports = router;

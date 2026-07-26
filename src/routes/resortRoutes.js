const express = require('express');
const router = express.Router({ mergeParams: true });
const { protect, authorize } = require('../middlewares/auth');
const {
  getResorts,
  getResort,
  createResort,
  updateResort,
  deleteResort,
  assignAdmin,
} = require('../controllers/resortController');

// Include activity router for nested routes
const activityRouter = require('./activityRoutes');
router.use('/:resortId/activities', activityRouter);

router
  .route('/')
  .get(getResorts) // Public
  .post(protect, authorize('super_admin'), createResort);

router
  .route('/:id')
  .get(getResort) // Public
  .put(protect, authorize('super_admin', 'resort_admin'), updateResort)
  .delete(protect, authorize('super_admin'), deleteResort);

router.post(
  '/:id/assign-admin',
  protect,
  authorize('super_admin'),
  assignAdmin
);

module.exports = router;

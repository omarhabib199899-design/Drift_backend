const express = require('express');
const router = express.Router({ mergeParams: true }); // get :resortId from parent
const { protect, authorize } = require('../middlewares/auth');
const {
  getActivities,
  getActivity,
  createActivity,
  updateActivity,
  deleteActivity,
} = require('../controllers/activityController');

router
  .route('/')
  .get(getActivities) // Public
  .post(protect, authorize('resort_admin', 'super_admin'), createActivity);

router
  .route('/:id')
  .get(getActivity) // Public
  .put(protect, authorize('resort_admin', 'super_admin'), updateActivity)
  .delete(protect, authorize('resort_admin', 'super_admin'), deleteActivity);

module.exports = router;

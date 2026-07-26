const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const validate = require('../middlewares/validate');
const { protect, authorize } = require('../middlewares/auth');
const {
  createBooking,
  stripeWebhook,
  getMyBookings,
  getBooking,
  cancelBooking,
  getResortBookings,
  completeBooking,
  rescheduleBooking,
  checkAvailability,
} = require('../controllers/bookingController');

// ── Stripe Webhook (raw body — mounted with express.raw() in server.js) ───────
router.post('/webhook', stripeWebhook);

// ── Public — availability check ──────────────────────────────────────────────
router.get(
  '/availability',
  [
    query('activityId').isMongoId().withMessage('Valid activityId required'),
    query('activityDate').isISO8601().withMessage('Valid activityDate required'),
    query('activityTime')
      .matches(/^([0-1]\d|2[0-3]):([0-5]\d)$/)
      .withMessage('activityTime must be HH:MM format'),
    validate,
  ],
  checkAvailability
);

// ── Guest routes ──────────────────────────────────────────────────────────────
router.post(
  '/',
  protect,
  authorize('guest'),
  [
    body('activityId').isMongoId().withMessage('Valid activity ID required'),
    body('checkInDate').isISO8601().withMessage('Valid check-in date required'),
    body('checkOutDate').isISO8601().withMessage('Valid check-out date required'),
    body('roomNumber').trim().notEmpty().withMessage('Room number is required'),
    body('activityDate').isISO8601().withMessage('Valid activity date required'),
    body('activityTime')
      .matches(/^([0-1]\d|2[0-3]):([0-5]\d)$/)
      .withMessage('Activity time must be HH:MM format'),
    body('participants').isInt({ min: 1 }).withMessage('At least 1 participant required'),
    validate,
  ],
  createBooking
);

router.get('/my', protect, authorize('guest'), getMyBookings);

// ── Admin: resort bookings ────────────────────────────────────────────────────
router.get(
  '/resort/:resortId',
  protect,
  authorize('resort_admin', 'super_admin'),
  getResortBookings
);

// ── Single booking actions ────────────────────────────────────────────────────
router.get('/:id', protect, getBooking);

router.put('/:id/cancel', protect, cancelBooking);

router.put(
  '/:id/complete',
  protect,
  authorize('resort_admin', 'super_admin'),
  completeBooking
);

router.put(
  '/:id/reschedule',
  protect,
  authorize('resort_admin', 'super_admin'),
  [
    body('activityDate').isISO8601().withMessage('Valid activityDate required'),
    body('activityTime')
      .matches(/^([0-1]\d|2[0-3]):([0-5]\d)$/)
      .withMessage('activityTime must be HH:MM format'),
    validate,
  ],
  rescheduleBooking
);

module.exports = router;

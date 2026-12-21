const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const asyncHandler = require('../utils/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const Booking = require('../models/Booking');
const Activity = require('../models/Activity');
const Resort = require('../models/Resort');
const User = require('../models/User');
const sendEmail = require('../utils/sendEmail');
const {
  bookingConfirmedTemplate,
  bookingCancelledTemplate,
  bookingRescheduledTemplate,
} = require('../utils/emailTemplates');
const rewards = require('../services/rewardsService');

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const buildBookingPayload = (booking, activity, resort) => ({
  id: booking._id,
  activityName: activity?.name || 'N/A',
  resortName: resort?.name || 'N/A',
  activityDate: new Date(booking.activityDate).toDateString(),
  activityTime: booking.activityTime,
  participants: booking.participants,
  roomNumber: booking.roomNumber,
  totalAmount: booking.totalAmount,
  currency: booking.currency,
  paymentStatus: booking.paymentStatus,
});

/**
 * CANCELLATION WINDOW POLICY
 * Free cancellation up to CANCEL_FREE_HOURS before the activity (default 24h).
 * Override via CANCEL_FREE_HOURS env var.
 */
const CANCEL_FREE_HOURS = Number(process.env.CANCEL_FREE_HOURS) || 24;

const isFreeRefundEligible = (activityDate) => {
  const hoursUntilActivity = (new Date(activityDate) - Date.now()) / (1000 * 60 * 60);
  return hoursUntilActivity >= CANCEL_FREE_HOURS;
};

// ─────────────────────────────────────────────────────────────────────────────
// GUEST — Create booking + Stripe PaymentIntent
// ─────────────────────────────────────────────────────────────────────────────

// @route   POST /api/bookings
// @access  Private — guest
exports.createBooking = asyncHandler(async (req, res, next) => {
  const {
    activityId,
    checkInDate,
    checkOutDate,
    roomNumber,
    activityDate,
    activityTime,
    participants,
  } = req.body;

  // 1. Validate activity
  const activity = await Activity.findById(activityId).populate('resort');
  if (!activity || !activity.isActive) {
    return next(new ErrorResponse('Activity not found or not available', 404));
  }

  const resort = activity.resort;

  // 2. Per-booking participant limit
  if (participants > activity.maxParticipants) {
    return next(
      new ErrorResponse(`Max participants for this activity is ${activity.maxParticipants}`, 400)
    );
  }

  // 3. Slot conflict check — count existing bookings for this exact slot
  const slotBookings = await Booking.find({
    activity: activityId,
    activityDate: new Date(activityDate),
    activityTime,
    status: { $in: ['pending', 'confirmed'] },
  });

  const takenSpots = slotBookings.reduce((sum, b) => sum + b.participants, 0);
  const availableSpots = activity.maxParticipants - takenSpots;

  if (participants > availableSpots) {
    return next(
      new ErrorResponse(
        availableSpots <= 0
          ? 'This time slot is fully booked. Please choose another time.'
          : `Only ${availableSpots} spot(s) left for this time slot.`,
        400
      )
    );
  }

  const pricePerPerson = activity.price;
  const totalAmount = pricePerPerson * participants;
  const currency = resort.currency?.toLowerCase() || 'usd';

  // 4. Create Stripe PaymentIntent
  const paymentIntent = await stripe.paymentIntents.create({
    amount: Math.round(totalAmount * 100),
    currency,
    automatic_payment_methods: { enabled: true },
    metadata: {
      guestId: req.user.id,
      activityId: activity._id.toString(),
      resortId: resort._id.toString(),
      roomNumber,
    },
    description: `Booking: ${activity.name} at ${resort.name} — Room ${roomNumber}`,
  });

  // 5. Save booking — clientSecret is NOT stored in DB
  const booking = await Booking.create({
    guest: req.user.id,
    resort: resort._id,
    activity: activity._id,
    checkInDate,
    checkOutDate,
    roomNumber,
    activityDate,
    activityTime,
    participants,
    pricePerPerson,
    totalAmount,
    currency,
    status: 'pending',
    paymentStatus: 'unpaid',
    stripePaymentIntentId: paymentIntent.id,
  });

  res.status(201).json({
    success: true,
    data: {
      booking,
      clientSecret: paymentIntent.client_secret,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// STRIPE WEBHOOK
// ─────────────────────────────────────────────────────────────────────────────

// @route   POST /api/bookings/webhook
// @access  Public (Stripe only — verified by signature)
exports.stripeWebhook = asyncHandler(async (req, res, next) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'payment_intent.succeeded') {
    const paymentIntent = event.data.object;

    const booking = await Booking.findOne({
      stripePaymentIntentId: paymentIntent.id,
    }).populate('activity', 'name').populate('resort', 'name currency');

    if (booking) {
      booking.paymentStatus = 'paid';
      booking.status = 'confirmed';
      await booking.save();
      console.log(`Booking ${booking._id} confirmed via webhook`);

      // Send confirmation email
      try {
        const guest = await User.findById(booking.guest).select('name email');
        if (guest) {
          await sendEmail({
            to: guest.email,
            subject: '✅ Your Booking is Confirmed!',
            html: bookingConfirmedTemplate({
              name: guest.name,
              booking: buildBookingPayload(booking, booking.activity, booking.resort),
            }),
          });
        }
      } catch (emailErr) {
        console.error('Confirmation email failed:', emailErr.message);
      }
    }
  }

  if (event.type === 'payment_intent.payment_failed') {
    const paymentIntent = event.data.object;
    const booking = await Booking.findOne({ stripePaymentIntentId: paymentIntent.id });
    if (booking) {
      booking.status = 'cancelled';
      booking.notes = 'Payment failed';
      await booking.save();
    }
  }

  res.json({ received: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// GUEST — View own bookings
// ─────────────────────────────────────────────────────────────────────────────

// @route   GET /api/bookings/my
// @access  Private — guest
exports.getMyBookings = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = { guest: req.user.id };
  if (status) filter.status = status;

  const bookings = await Booking.find(filter)
    .populate('resort', 'name location coverImage')
    .populate('activity', 'name category price coverImage')
    .sort({ createdAt: -1 });

  res.status(200).json({ success: true, count: bookings.length, data: bookings });
});

// @route   GET /api/bookings/:id
// @access  Private — guest (own) | resort_admin | super_admin
exports.getBooking = asyncHandler(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id)
    .populate('guest', 'name email phone')
    .populate('resort', 'name location')
    .populate('activity', 'name category price duration');

  if (!booking) return next(new ErrorResponse('Booking not found', 404));

  const isOwner = booking.guest._id.toString() === req.user.id;
  const isResortAdmin =
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() === booking.resort._id.toString();
  const isSuperAdmin = req.user.role === 'super_admin';

  if (!isOwner && !isResortAdmin && !isSuperAdmin) {
    return next(new ErrorResponse('Not authorized to view this booking', 403));
  }

  res.status(200).json({ success: true, data: booking });
});

// @route   PUT /api/bookings/:id/cancel
// @access  Private — guest (own) | resort_admin | super_admin
exports.cancelBooking = asyncHandler(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id)
    .populate('activity', 'name')
    .populate('resort', 'name');

  if (!booking) return next(new ErrorResponse('Booking not found', 404));

  const isOwner = booking.guest.toString() === req.user.id;
  const isResortAdmin =
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() === booking.resort._id.toString();
  const isSuperAdmin = req.user.role === 'super_admin';

  if (!isOwner && !isResortAdmin && !isSuperAdmin) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  if (['cancelled', 'completed'].includes(booking.status)) {
    return next(
      new ErrorResponse(`Cannot cancel a booking that is already ${booking.status}`, 400)
    );
  }

  // Cancellation window policy — admins always bypass, guests must be within window
  const eligibleForRefund =
    isSuperAdmin || isResortAdmin || isFreeRefundEligible(booking.activityDate);

  if (!eligibleForRefund && isOwner) {
    return next(
      new ErrorResponse(
        `Free cancellation window has passed. Cancellations must be made at least ${CANCEL_FREE_HOURS} hours before the activity.`,
        400
      )
    );
  }

  // Issue Stripe refund if paid and eligible
  if (booking.paymentStatus === 'paid' && booking.stripePaymentIntentId && eligibleForRefund) {
    try {
      await stripe.refunds.create({ payment_intent: booking.stripePaymentIntentId });
      booking.paymentStatus = 'refunded';
    } catch (err) {
      console.error('Stripe refund error:', err.message);
      booking.paymentStatus = 'refund_failed';
    }
  }

  booking.status = 'cancelled';
  booking.cancelledAt = new Date();
  booking.cancelledBy = req.user.id;
  booking.notes = req.body.reason || '';
  await booking.save();

  // Send cancellation email
  try {
    const guest = await User.findById(booking.guest).select('name email');
    if (guest) {
      await sendEmail({
        to: guest.email,
        subject: 'Your Booking Has Been Cancelled',
        html: bookingCancelledTemplate({
          name: guest.name,
          booking: buildBookingPayload(booking, booking.activity, booking.resort),
          reason: booking.notes,
        }),
      });
    }
  } catch (emailErr) {
    console.error('Cancellation email failed:', emailErr.message);
  }

  res.status(200).json({ success: true, data: booking });
});

// ─────────────────────────────────────────────────────────────────────────────
// RESORT ADMIN — Resort bookings
// ─────────────────────────────────────────────────────────────────────────────

// @route   GET /api/bookings/resort/:resortId
// @access  Private — resort_admin (own) | super_admin
exports.getResortBookings = asyncHandler(async (req, res, next) => {
  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== req.params.resortId
  ) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  const { status, paymentStatus, from, to } = req.query;
  const filter = { resort: req.params.resortId };

  if (status) filter.status = status;
  if (paymentStatus) filter.paymentStatus = paymentStatus;
  if (from || to) {
    filter.activityDate = {};
    if (from) filter.activityDate.$gte = new Date(from);
    if (to) filter.activityDate.$lte = new Date(to);
  }

  const bookings = await Booking.find(filter)
    .populate('guest', 'name email phone')
    .populate('activity', 'name category price')
    .sort({ createdAt: -1 });

  const stats = {
    total: bookings.length,
    confirmed: bookings.filter((b) => b.status === 'confirmed').length,
    pending: bookings.filter((b) => b.status === 'pending').length,
    cancelled: bookings.filter((b) => b.status === 'cancelled').length,
    totalRevenue: bookings
      .filter((b) => b.paymentStatus === 'paid')
      .reduce((sum, b) => sum + b.totalAmount, 0),
  };

  res.status(200).json({ success: true, stats, count: bookings.length, data: bookings });
});

// @route   PUT /api/bookings/:id/complete
// @access  Private — resort_admin | super_admin
exports.completeBooking = asyncHandler(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) return next(new ErrorResponse('Booking not found', 404));

  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== booking.resort.toString()
  ) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  if (booking.status !== 'confirmed') {
    return next(new ErrorResponse('Only confirmed bookings can be completed', 400));
  }

  booking.status = 'completed';
  await booking.save();

  // Loyalty is credited here and nowhere else: a booking becomes worth points
  // only once it is actually completed. The booking id is the idempotency key,
  // so completing the same booking twice pays once. A rewards failure must not
  // undo a completed booking, so it is logged rather than thrown.
  try {
    await rewards.awardPoints({
      userId: booking.guest,
      type: 'booking_completed',
      sourceKind: 'booking',
      sourceId: booking._id,
      sourceKey: `booking:${booking._id}`,
    });
    await rewards.settleReferral(booking.guest);
  } catch (err) {
    console.error('Reward award failed for booking', booking._id.toString(), err.message);
  }

  res.status(200).json({ success: true, data: booking });
});

// ─────────────────────────────────────────────────────────────────────────────
// RESORT ADMIN — Reschedule a booking
// ─────────────────────────────────────────────────────────────────────────────

// @route   PUT /api/bookings/:id/reschedule
// @access  Private — resort_admin (own resort) | super_admin
exports.rescheduleBooking = asyncHandler(async (req, res, next) => {
  const { activityDate, activityTime } = req.body;

  if (!activityDate || !activityTime) {
    return next(new ErrorResponse('New activityDate and activityTime are required', 400));
  }

  const booking = await Booking.findById(req.params.id)
    .populate('activity', 'name maxParticipants')
    .populate('resort', 'name');

  if (!booking) return next(new ErrorResponse('Booking not found', 404));

  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== booking.resort._id.toString()
  ) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  if (['cancelled', 'completed'].includes(booking.status)) {
    return next(new ErrorResponse(`Cannot reschedule a ${booking.status} booking`, 400));
  }

  // Slot conflict check for the new time
  const slotBookings = await Booking.find({
    activity: booking.activity._id,
    activityDate: new Date(activityDate),
    activityTime,
    status: { $in: ['pending', 'confirmed'] },
    _id: { $ne: booking._id },
  });

  const takenSpots = slotBookings.reduce((sum, b) => sum + b.participants, 0);
  const availableSpots = booking.activity.maxParticipants - takenSpots;

  if (booking.participants > availableSpots) {
    return next(
      new ErrorResponse(
        availableSpots <= 0
          ? 'The new time slot is fully booked.'
          : `Only ${availableSpots} spot(s) available in the new time slot.`,
        400
      )
    );
  }

  const oldDate = new Date(booking.activityDate).toDateString();
  const oldTime = booking.activityTime;

  booking.activityDate = new Date(activityDate);
  booking.activityTime = activityTime;
  await booking.save();

  // Send reschedule email
  try {
    const guest = await User.findById(booking.guest).select('name email');
    if (guest) {
      await sendEmail({
        to: guest.email,
        subject: '🗓️ Your Booking Has Been Rescheduled',
        html: bookingRescheduledTemplate({
          name: guest.name,
          booking: buildBookingPayload(booking, booking.activity, booking.resort),
          oldDate,
          oldTime,
        }),
      });
    }
  } catch (emailErr) {
    console.error('Reschedule email failed:', emailErr.message);
  }

  res.status(200).json({ success: true, data: booking });
});

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC — Check available spots for a time slot
// ─────────────────────────────────────────────────────────────────────────────

// @route   GET /api/bookings/availability
// @query   activityId, activityDate, activityTime
// @access  Public
exports.checkAvailability = asyncHandler(async (req, res, next) => {
  const { activityId, activityDate, activityTime } = req.query;

  if (!activityId || !activityDate || !activityTime) {
    return next(
      new ErrorResponse('activityId, activityDate, and activityTime are required', 400)
    );
  }

  const activity = await Activity.findById(activityId).select('name maxParticipants isActive');
  if (!activity || !activity.isActive) {
    return next(new ErrorResponse('Activity not found', 404));
  }

  const slotBookings = await Booking.find({
    activity: activityId,
    activityDate: new Date(activityDate),
    activityTime,
    status: { $in: ['pending', 'confirmed'] },
  });

  const takenSpots = slotBookings.reduce((sum, b) => sum + b.participants, 0);
  const availableSpots = Math.max(activity.maxParticipants - takenSpots, 0);

  res.status(200).json({
    success: true,
    data: {
      activityId,
      activityDate,
      activityTime,
      maxParticipants: activity.maxParticipants,
      takenSpots,
      availableSpots,
      isAvailable: availableSpots > 0,
    },
  });
});

const mongoose = require('mongoose');

const BookingSchema = new mongoose.Schema(
  {
    guest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Guest is required'],
    },
    resort: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Resort',
      required: true,
    },
    activity: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Activity',
      required: [true, 'Activity is required'],
    },
    // Stay details — submitted by guest in booking form
    checkInDate: {
      type: Date,
      required: [true, 'Check-in date is required'],
    },
    checkOutDate: {
      type: Date,
      required: [true, 'Check-out date is required'],
    },
    roomNumber: {
      type: String,
      required: [true, 'Room number is required'],
      trim: true,
    },
    // Activity date/time the guest wants
    activityDate: {
      type: Date,
      required: [true, 'Activity date is required'],
    },
    activityTime: {
      type: String, // "10:00"
      required: [true, 'Activity time is required'],
    },
    participants: {
      type: Number,
      default: 1,
      min: 1,
    },
    // Pricing snapshot (at time of booking)
    pricePerPerson: {
      type: Number,
      required: true,
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      default: 'usd',
      lowercase: true,
    },
    // Booking status flow: pending → confirmed → cancelled / completed
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'cancelled', 'completed'],
      default: 'pending',
    },
    // Payment
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded', 'refund_failed'],
      default: 'unpaid',
    },
    stripePaymentIntentId: {
      type: String,
      default: null,
    },
    // NOTE: stripeClientSecret is intentionally NOT stored in DB.
    // It is returned only in the createBooking response for frontend Stripe.js use.
    // Admin notes or cancellation reason
    notes: {
      type: String,
      default: '',
    },
    cancelledAt: Date,
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true }
);

// Validation: checkout must be after checkin
BookingSchema.pre('save', function (next) {
  if (this.checkOutDate <= this.checkInDate) {
    return next(new Error('Check-out date must be after check-in date'));
  }
  // Auto-compute totalAmount
  this.totalAmount = this.pricePerPerson * this.participants;
  next();
});

// Index for resort admin queries
BookingSchema.index({ resort: 1, status: 1 });
BookingSchema.index({ guest: 1, status: 1 });
BookingSchema.index({ stripePaymentIntentId: 1 });

module.exports = mongoose.model('Booking', BookingSchema);

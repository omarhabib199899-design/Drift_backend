const mongoose = require("mongoose");
const crypto = require("crypto");

// A coupon is what a guest actually receives for their points. It is issued
// once, belongs to one account, and can be spent once.
const CouponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    offerId: { type: String, required: true },
    title: { type: String, required: true },
    discountPercent: { type: Number, required: true, min: 1, max: 100 },
    pointsSpent: { type: Number, required: true, min: 0 },

    status: {
      type: String,
      enum: ["active", "used", "expired"],
      default: "active",
      index: true,
    },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    usedOnBooking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      default: null,
    },
  },
  { timestamps: true },
);

// A coupon past its date is spent as far as the guest is concerned, whatever
// the stored status says — the status is only corrected lazily.
CouponSchema.methods.isRedeemable = function () {
  return this.status === "active" && this.expiresAt > new Date();
};

// Unambiguous to read aloud down a phone line: no O/0, I/1, etc.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

CouponSchema.statics.generateCode = function (prefix = "DRIFT") {
  const bytes = crypto.randomBytes(8);
  let body = "";
  for (const b of bytes) body += ALPHABET[b % ALPHABET.length];
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}`;
};

module.exports = mongoose.model("Coupon", CouponSchema);

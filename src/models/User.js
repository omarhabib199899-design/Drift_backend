const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      maxlength: [100, "Name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, "Please enter a valid email"],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [6, "Password must be at least 6 characters"],
      select: false, // never returned in queries by default
    },
    role: {
      type: String,
      enum: ["guest", "resort_admin", "super_admin"],
      default: "guest",
    },
    // Only for resort_admin — which resort they manage
    resort: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resort",
      default: null,
    },
    phone: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    resetPasswordToken: String,
    resetPasswordExpire: Date,

    // ── Admin invitation ─────────────────────────────────────────────────────
    inviteToken: String,
    inviteExpire: Date,

    // ── Email OTP verification ──────────────────────────────────────────────
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    emailOtp: String, // stores hashed OTP
    emailOtpExpire: Date,

    // ── Rewards wallet ───────────────────────────────────────────────────────
    // balance and lifetimeEarned are a cache of the RewardTransaction ledger,
    // kept here so a wallet can be read without replaying every entry. The
    // ledger is the source of truth; these are rebuilt from it if they drift.
    rewards: {
      balance: { type: Number, default: 0, min: 0 },
      lifetimeEarned: { type: Number, default: 0, min: 0 },
      referralCode: { type: String, unique: true, sparse: true, uppercase: true },
      referredBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      // Set once the referrer has been paid for this account, so a guest can
      // never earn their referrer a second reward.
      referralRewarded: { type: Boolean, default: false },
    },

    // ── Identity verification (passport / national ID) ───────────────────────
    // The document image itself lives in GridFS; only its id is kept here, so
    // a user record can be read freely without carrying the document around.
    verification: {
      status: {
        type: String,
        enum: ["not_submitted", "pending", "approved", "rejected"],
        default: "not_submitted",
      },
      documentType: {
        type: String,
        enum: ["passport", "national_id"],
        default: null,
      },
      documentNumber: { type: String, trim: true },
      nationality: { type: String, trim: true },
      expiryDate: Date,
      fileId: { type: mongoose.Schema.Types.ObjectId, default: null },
      mimeType: String,
      submittedAt: Date,
      reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      reviewedAt: Date,
      rejectionReason: String,
    },
  },
  { timestamps: true },
);

// Hash password before saving
UserSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Sign JWT and return
UserSchema.methods.getSignedJwtToken = function () {
  return jwt.sign(
    { id: this._id, role: this.role, resort: this.resort },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE },
  );
};

// Match entered password to hashed
UserSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Generate and hash password reset token (expires in 10 min)
UserSchema.methods.getResetPasswordToken = function () {
  const resetToken = crypto.randomBytes(20).toString("hex");

  // Hash and store on the document
  this.resetPasswordToken = crypto
    .createHash("sha256")
    .update(resetToken)
    .digest("hex");

  this.resetPasswordExpire = Date.now() + 10 * 60 * 1000; // 10 minutes

  return resetToken; // return the plain token (sent in email)
};

// Generate and hash an invite token (expires in 3 days)
UserSchema.methods.getInviteToken = function () {
  const inviteToken = crypto.randomBytes(20).toString("hex");

  this.inviteToken = crypto
    .createHash("sha256")
    .update(inviteToken)
    .digest("hex");

  this.inviteExpire = Date.now() + 3 * 24 * 60 * 60 * 1000; // 3 days

  return inviteToken; // return the plain token (sent in email)
};

// Generate a 6-digit OTP, hash it, store it, return the plain value
UserSchema.methods.generateEmailOtp = function () {
  const otp = Math.floor(100000 + Math.random() * 900000).toString(); // "382947"

  this.emailOtp = crypto.createHash("sha256").update(otp).digest("hex");

  this.emailOtpExpire = Date.now() + 1 * 60 * 1000; // 10 minutes

  return otp; // send this in the email
};

UserSchema.methods.isIdVerified = function () {
  return this.verification?.status === "approved";
};

module.exports = mongoose.model("User", UserSchema);

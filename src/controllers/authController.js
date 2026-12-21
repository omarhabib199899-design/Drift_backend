const asyncHandler = require("../utils/asyncHandler");
const ErrorResponse = require("../utils/errorResponse");
const User = require("../models/User");
const crypto = require("crypto");
const sendEmail = require("../utils/sendEmail");
const {
  forgotPasswordTemplate,
  otpTemplate,
} = require("../utils/emailTemplates");
const { baseUrl, openAppPage, expiredPage, isToken } = require("../utils/appLink");
const rewards = require("../services/rewardsService");

// Helper: create token and send response
const sendTokenResponse = (user, statusCode, res) => {
  const token = user.getSignedJwtToken();

  res.status(statusCode).json({
    success: true,
    token,
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      resort: user.resort,
      phone: user.phone,
    },
  });
};

// ── @route   POST /api/auth/register
// ── @access  Public (guest self-register only)
exports.register = asyncHandler(async (req, res, next) => {
  const { name, email, password, phone, referralCode } = req.body;

  const existing = await User.findOne({ email });
  if (existing) {
    return next(new ErrorResponse("Email already registered", 400));
  }

  const user = await User.create({
    name,
    email,
    password,
    phone,
    role: "guest",
  });

  const otp = user.generateEmailOtp();
  await user.save({ validateBeforeSave: false });

  try {
    await sendEmail({
      to: user.email,
      subject: "🔐 Verify Your Email — Resort Booking",
      html: otpTemplate({ name: user.name, otp }),
    });
  } catch (err) {
    await user.deleteOne();
    return next(
      new ErrorResponse(
        "Could not send verification email. Please try again.",
        500,
      ),
    );
  }

  // A bad or missing referral code must never block a sign-up, so this is
  // attempted after the account is safely created and the email has gone out.
  if (referralCode) {
    try {
      await rewards.attachReferrer(user._id, referralCode);
    } catch (err) {
      console.error("Referral attach failed:", err.message);
    }
  }

  res.status(201).json({
    success: true,
    message:
      "Registration successful. A 6-digit OTP has been sent to your email.",
    email: user.email,
  });
});

// ── @route   POST /api/auth/login
// ── @access  Public (all roles)
exports.login = asyncHandler(async (req, res, next) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return next(new ErrorResponse("Please provide email and password", 400));
  }

  const user = await User.findOne({ email }).select("+password");

  if (!user) {
    return next(new ErrorResponse("Invalid credentials", 401));
  }

  if (!user.isActive) {
    if (user.inviteToken) {
      return next(
        new ErrorResponse(
          "Please accept your invitation email before logging in.",
          401,
        ),
      );
    }
    return next(new ErrorResponse("Your account has been deactivated", 401));
  }

  if (!user.isEmailVerified && user.role === "guest") {
    return next(
      new ErrorResponse(
        "Please verify your email before logging in. Check your inbox for the OTP.",
        401,
      ),
    );
  }

  const isMatch = await user.matchPassword(password);
  if (!isMatch) {
    return next(new ErrorResponse("Invalid credentials", 401));
  }

  sendTokenResponse(user, 200, res);
});

// ── @route   GET /api/auth/me
// ── @access  Private
exports.getMe = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.user.id).populate(
    "resort",
    "name location",
  );

  res.status(200).json({
    success: true,
    data: user,
  });
});

// ── @route   PUT /api/auth/updateprofile
// ── @access  Private
exports.updateProfile = asyncHandler(async (req, res, next) => {
  const { name, phone } = req.body;

  const user = await User.findByIdAndUpdate(
    req.user.id,
    { name, phone },
    { new: true, runValidators: true },
  );

  res.status(200).json({ success: true, data: user });
});

// ── @route   PUT /api/auth/updatepassword
// ── @access  Private
exports.updatePassword = asyncHandler(async (req, res, next) => {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user.id).select("+password");

  if (!(await user.matchPassword(currentPassword))) {
    return next(new ErrorResponse("Current password is incorrect", 401));
  }

  user.password = newPassword;
  await user.save();

  sendTokenResponse(user, 200, res);
});

// ── @route   POST /api/auth/verify-otp
// ── @access  Public
exports.verifyOtp = asyncHandler(async (req, res, next) => {
  const { email, otp } = req.body;

  if (!email || !otp) {
    return next(new ErrorResponse("Email and OTP are required", 400));
  }

  const hashedOtp = require("crypto")
    .createHash("sha256")
    .update(otp.trim())
    .digest("hex");

  const user = await User.findOne({
    email,
    emailOtp: hashedOtp,
    emailOtpExpire: { $gt: Date.now() },
  });

  if (!user) {
    return next(new ErrorResponse("Invalid or expired OTP", 400));
  }

  user.isEmailVerified = true;
  user.emailOtp = undefined;
  user.emailOtpExpire = undefined;
  await user.save({ validateBeforeSave: false });

  // Welcome points land once the email is proven, not at sign-up, so an
  // abandoned registration never mints points. Keyed per user, so a replayed
  // verification cannot pay twice, and a failure here never blocks the login.
  if (user.role === "guest") {
    try {
      await rewards.awardPoints({
        userId: user._id,
        type: "signup_bonus",
        sourceKind: "user",
        sourceId: user._id,
        sourceKey: `signup:${user._id}`,
      });
    } catch (err) {
      console.error("Signup bonus failed:", err.message);
    }
  }

  sendTokenResponse(user, 200, res);
});

// ── @route   POST /api/auth/resend-otp
// ── @access  Public
exports.resendOtp = asyncHandler(async (req, res, next) => {
  const { email } = req.body;

  if (!email) {
    return next(new ErrorResponse("Email is required", 400));
  }

  const user = await User.findOne({ email });

  if (!user || user.isEmailVerified) {
    return res.status(200).json({
      success: true,
      message:
        "If that email exists and is unverified, a new OTP has been sent.",
    });
  }

  if (user.emailOtpExpire && user.emailOtpExpire > Date.now() + 9 * 60 * 1000) {
    return next(
      new ErrorResponse(
        "Please wait a moment before requesting a new OTP.",
        429,
      ),
    );
  }

  const otp = user.generateEmailOtp();
  await user.save({ validateBeforeSave: false });

  try {
    await sendEmail({
      to: user.email,
      subject: "🔐 Your New Verification OTP — Resort Booking",
      html: otpTemplate({ name: user.name, otp }),
    });
  } catch (err) {
    user.emailOtp = undefined;
    user.emailOtpExpire = undefined;
    await user.save({ validateBeforeSave: false });
    return next(
      new ErrorResponse("Could not send OTP email. Please try again.", 500),
    );
  }

  res.status(200).json({
    success: true,
    message: "If that email exists and is unverified, a new OTP has been sent.",
  });
});

// ── @route   POST /api/auth/forgotpassword
// ── @access  Public
exports.forgotPassword = asyncHandler(async (req, res, next) => {
  const user = await User.findOne({ email: req.body.email });

  if (!user) {
    return res.status(200).json({
      success: true,
      message: "If that email exists, a reset link has been sent.",
    });
  }

  const resetToken = user.getResetPasswordToken();
  await user.save({ validateBeforeSave: false });

  const resetUrl = `${baseUrl(req)}/api/auth/reset-redirect/${resetToken}`;

  try {
    await sendEmail({
      to: user.email,
      subject: "Password Reset Request",
      html: forgotPasswordTemplate({ name: user.name, resetUrl }),
    });

    res.status(200).json({
      success: true,
      message: "If that email exists, a reset link has been sent.",
    });
  } catch (err) {
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save({ validateBeforeSave: false });

    return next(new ErrorResponse("Email could not be sent", 500));
  }
});

// ── @route   GET /api/auth/reset-redirect/:token   ← NEW
// ── @access  Public
exports.resetRedirect = asyncHandler(async (req, res) => {
  const { token } = req.params;
  if (!isToken(token)) {
    return res.status(400).type("html").send(
      expiredPage("That link isn't valid", "Request a new password reset from the Drift app."),
    );
  }
  res.type("html").send(
    openAppPage({
      deepLink: `drift://resetpassword/${token}`,
      heading: "Reset your password",
      body: "Tap below to open Drift and choose a new password.",
      action: "Open Drift",
    }),
  );
});

// ── @route   PUT /api/auth/resetpassword/:resettoken
// ── @access  Public
exports.resetPassword = asyncHandler(async (req, res, next) => {
  const resetPasswordToken = crypto
    .createHash("sha256")
    .update(req.params.resettoken)
    .digest("hex");

  const user = await User.findOne({
    resetPasswordToken,
    resetPasswordExpire: { $gt: Date.now() },
  });

  if (!user) {
    return next(new ErrorResponse("Invalid or expired reset token", 400));
  }

  user.password = req.body.password;
  user.resetPasswordToken = undefined;
  user.resetPasswordExpire = undefined;
  await user.save();

  sendTokenResponse(user, 200, res);
});

// ── @route   GET /api/auth/invite-redirect/:token
// ── @access  Public
exports.inviteRedirect = asyncHandler(async (req, res) => {
  const { token } = req.params;
  if (!isToken(token)) {
    return res.status(400).type("html").send(
      expiredPage("That link isn't valid", "Ask for a fresh invitation email."),
    );
  }
  res.type("html").send(
    openAppPage({
      deepLink: `drift://acceptinvite/${token}`,
      heading: "Welcome to Drift",
      body: "Tap below to open Drift and set your password.",
      action: "Open Drift",
    }),
  );
});

// ── @route   PUT /api/auth/accept-invite/:token
// ── @access  Public
exports.acceptInvite = asyncHandler(async (req, res, next) => {
  const inviteToken = crypto
    .createHash("sha256")
    .update(req.params.token)
    .digest("hex");

  const user = await User.findOne({
    inviteToken,
    inviteExpire: { $gt: Date.now() },
  });

  if (!user) {
    return next(new ErrorResponse("Invalid or expired invite token", 400));
  }

  user.password = req.body.password;
  user.isActive = true;
  user.inviteToken = undefined;
  user.inviteExpire = undefined;
  await user.save();

  sendTokenResponse(user, 200, res);
});

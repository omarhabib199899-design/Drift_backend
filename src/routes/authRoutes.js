const express = require("express");
const router = express.Router();
const { body } = require("express-validator");
const validate = require("../middlewares/validate");
const { protect } = require("../middlewares/auth");
const {
  register,
  login,
  getMe,
  updateProfile,
  updatePassword,
  forgotPassword,
  resetPassword,
  resetRedirect, // ← NEW
  verifyOtp,
  resendOtp,
  inviteRedirect,
  acceptInvite,
} = require("../controllers/authController");

// Register
router.post(
  "/register",
  [
    body("name").trim().notEmpty().withMessage("Name is required"),
    body("email").isEmail().withMessage("Valid email is required"),
    body("password")
      .isLength({ min: 6 })
      .withMessage("Password must be at least 6 characters"),
    validate,
  ],
  register,
);

// Login
router.post(
  "/login",
  [
    body("email").isEmail().withMessage("Valid email is required"),
    body("password").notEmpty().withMessage("Password is required"),
    validate,
  ],
  login,
);

// OTP verification (after register)
router.post(
  "/verify-otp",
  [
    body("email").isEmail().withMessage("Valid email is required"),
    body("otp")
      .isLength({ min: 6, max: 6 })
      .isNumeric()
      .withMessage("OTP must be a 6-digit number"),
    validate,
  ],
  verifyOtp,
);

// Resend OTP
router.post(
  "/resend-otp",
  [body("email").isEmail().withMessage("Valid email is required"), validate],
  resendOtp,
);

// Protected routes
router.get("/me", protect, getMe);
router.put("/updateprofile", protect, updateProfile);
router.put(
  "/updatepassword",
  protect,
  [
    body("currentPassword").notEmpty().withMessage("Current password required"),
    body("newPassword")
      .isLength({ min: 6 })
      .withMessage("New password must be at least 6 characters"),
    validate,
  ],
  updatePassword,
);

// ── Password reset (public) ──────────────────────────────────────────────────
router.post(
  "/forgotpassword",
  [body("email").isEmail().withMessage("Valid email is required"), validate],
  forgotPassword,
);

router.get("/reset-redirect/:token", resetRedirect); // ← NEW

router.put(
  "/resetpassword/:resettoken",
  [
    body("password")
      .isLength({ min: 6 })
      .withMessage("New password must be at least 6 characters"),
    validate,
  ],
  resetPassword,
);

// ── Admin invitations (public) ───────────────────────────────────────────────
router.get("/invite-redirect/:token", inviteRedirect);

router.put(
  "/accept-invite/:token",
  [
    body("password")
      .isLength({ min: 6 })
      .withMessage("Password must be at least 6 characters"),
    validate,
  ],
  acceptInvite,
);

module.exports = router;

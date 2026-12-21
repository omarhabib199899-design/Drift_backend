require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const connectDB = require("./config/db");
const errorHandler = require("./middlewares/errorHandler");

// ── Connect to MongoDB ─────────────────────────────────────────────────────
connectDB();

// ── Cleanup unverified users ───────────────────────────────────────────────
const User = require("./models/User");

const cleanupUnverifiedUsers = async () => {
  const deleted = await User.deleteMany({
    isEmailVerified: false,
    emailOtpExpire: { $lt: Date.now() },
  });
  if (deleted.deletedCount > 0) {
    console.log(`🧹 Cleaned up ${deleted.deletedCount} unverified user(s)`);
  }
  return deleted.deletedCount;
};

// Serverless functions don't stay warm between requests, so a setInterval
// here would silently stop running on Vercel. There, /api/cron/cleanup-unverified
// is hit by a Vercel Cron Job instead (see vercel.json) — locally/on a normal
// server we just keep the original interval.
if (!process.env.VERCEL) {
  setInterval(
    () => cleanupUnverifiedUsers().catch((err) => console.error("Cleanup error:", err.message)),
    1 * 60 * 1000,
  );
}

const app = express();

// Vercel terminates TLS in front of us, so req.protocol reads "http" and
// req.ip is the proxy unless Express is told to believe x-forwarded-*.
// The reset and invite emails build their own address from those headers.
app.set("trust proxy", 1);

// ── Security headers ───────────────────────────────────────────────────────
app.use(helmet());

// ── CORS ───────────────────────────────────────────────────────────────────
app.use(
  cors({
    origin: process.env.CLIENT_URL || "*",
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// ── Stripe Webhook — MUST come before express.json() to keep raw body ─────
// Stripe sends raw binary; json() would corrupt the signature verification
app.use(
  "/api/bookings/webhook",
  express.raw({ type: "application/json" }),
  require("./routes/bookingRoutes"),
);

// ── Body parsers ───────────────────────────────────────────────────────────
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// ── Request logger (dev only) ──────────────────────────────────────────────
if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

// ── Rate limiting ──────────────────────────────────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: {
    success: false,
    error: "Too many requests, please try again later.",
  },
});
app.use("/api", limiter);

// Auth rate limit (stricter)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: {
    success: false,
    error: "Too many login attempts, please try again later.",
  },
});
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);

// ── API Routes ─────────────────────────────────────────────────────────────
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/resorts", require("./routes/resortRoutes"));
app.use("/api/bookings", require("./routes/bookingRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));
app.use("/api/verifications", require("./routes/verificationRoutes"));
app.use("/api/rewards", require("./routes/rewardsRoutes"));
app.use("/api/community", require("./routes/communityRoutes"));

// ── Health check ───────────────────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "Resort Booking API is running",
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// ── Cron: cleanup unverified users (called by Vercel Cron in production) ──
app.get("/api/cron/cleanup-unverified", async (req, res, next) => {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  try {
    const deletedCount = await cleanupUnverifiedUsers();
    res.json({ success: true, deletedCount });
  } catch (err) {
    next(err);
  }
});

// ── 404 handler ────────────────────────────────────────────────────────────
app.use((req, res) => {
  res
    .status(404)
    .json({ success: false, error: `Route ${req.originalUrl} not found` });
});

// ── Global error handler ───────────────────────────────────────────────────
app.use(errorHandler);

// ── Start server (skipped on Vercel — it invokes the exported app directly) ─
const PORT = process.env.PORT || 5000;
let server;
if (!process.env.VERCEL) {
  server = app.listen(PORT, () => {
    console.log(
      `🚀 Server running in ${process.env.NODE_ENV} mode on port ${PORT}`,
    );
  });
}

// Handle unhandled promise rejections
process.on("unhandledRejection", (err) => {
  console.error("❌ Unhandled Rejection:", err.message);
  if (server) server.close(() => process.exit(1));
});

module.exports = app;

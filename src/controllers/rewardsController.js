const asyncHandler = require("../utils/asyncHandler");
const ErrorResponse = require("../utils/errorResponse");
const RewardTransaction = require("../models/RewardTransaction");
const Coupon = require("../models/Coupon");
const User = require("../models/User");
const { OFFERS, EARN_RULES, TIERS } = require("../config/rewards");
const rewards = require("../services/rewardsService");

// @desc    Wallet summary: balance, tier, referral code
// @route   GET /api/rewards/wallet
// @access  Private
exports.getWallet = asyncHandler(async (req, res) => {
  const wallet = await rewards.getWallet(req.user._id);
  res.json({ success: true, data: wallet });
});

// @desc    Points statement, newest first
// @route   GET /api/rewards/transactions
// @access  Private
exports.getTransactions = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const [items, total] = await Promise.all([
    RewardTransaction.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("type points balanceAfter title subtitle createdAt")
      .lean(),
    RewardTransaction.countDocuments({ user: req.user._id }),
  ]);

  res.json({
    success: true,
    count: items.length,
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
    data: items,
  });
});

// @desc    The reward catalogue, and how points are earned
// @route   GET /api/rewards/offers
// @access  Private
exports.getOffers = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select("rewards");
  const balance = (user && user.rewards && user.rewards.balance) || 0;

  res.json({
    success: true,
    data: {
      balance,
      offers: OFFERS.map((o) => ({ ...o, affordable: balance >= o.cost })),
      earnRules: Object.entries(EARN_RULES).map(([type, rule]) => ({
        type,
        points: rule.points,
        title: rule.title,
        subtitle: rule.subtitle,
      })),
      tiers: TIERS,
    },
  });
});

// @desc    Spend points on an offer and receive a coupon
// @route   POST /api/rewards/redeem
// @access  Private
exports.redeem = asyncHandler(async (req, res, next) => {
  const { offerId } = req.body;
  if (!offerId) return next(new ErrorResponse("offerId is required", 400));

  const result = await rewards.redeemOffer({ userId: req.user._id, offerId });
  if (!result.ok) return next(new ErrorResponse(result.error, 400));

  res.status(201).json({
    success: true,
    data: {
      balance: result.balance,
      coupon: {
        id: result.coupon._id,
        code: result.coupon.code,
        title: result.coupon.title,
        discountPercent: result.coupon.discountPercent,
        pointsSpent: result.coupon.pointsSpent,
        status: result.coupon.status,
        expiresAt: result.coupon.expiresAt,
      },
    },
  });
});

// @desc    The guest's coupons
// @route   GET /api/rewards/coupons
// @access  Private
exports.getCoupons = asyncHandler(async (req, res) => {
  const coupons = await Coupon.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .select("code offerId title discountPercent pointsSpent status expiresAt usedAt createdAt")
    .lean();

  const now = Date.now();
  const data = coupons.map((c) => ({
    ...c,
    // Report expiry truthfully even before the stored status is swept.
    status: c.status === "active" && new Date(c.expiresAt).getTime() <= now ? "expired" : c.status,
  }));

  res.json({ success: true, count: data.length, data });
});

// @desc    Referral code and how many guests have joined with it
// @route   GET /api/rewards/referral
// @access  Private
exports.getReferral = asyncHandler(async (req, res) => {
  const code = await rewards.ensureReferralCode(req.user._id);

  const [joined, rewarded] = await Promise.all([
    User.countDocuments({ "rewards.referredBy": req.user._id }),
    User.countDocuments({ "rewards.referredBy": req.user._id, "rewards.referralRewarded": true }),
  ]);

  res.json({
    success: true,
    data: {
      code,
      joined,
      rewarded,
      pointsPerReferral: EARN_RULES.referral.points,
      note: "Points are credited after your friend completes their first booking.",
    },
  });
});

// @desc    Attach a referral code to the signed-in account
// @route   POST /api/rewards/referral/claim
// @access  Private
exports.claimReferral = asyncHandler(async (req, res, next) => {
  const { code } = req.body;
  if (!code) return next(new ErrorResponse("code is required", 400));

  const result = await rewards.attachReferrer(req.user._id, code);
  if (!result.linked) {
    const messages = {
      invalid_code: "That referral code does not exist",
      self_referral: "You cannot refer yourself",
      already_referred: "A referral code is already attached to this account",
    };
    return next(new ErrorResponse(messages[result.reason] || "Could not apply this code", 400));
  }

  res.json({ success: true, message: "Referral code applied" });
});

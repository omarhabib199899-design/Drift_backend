const crypto = require("crypto");
const User = require("../models/User");
const RewardTransaction = require("../models/RewardTransaction");
const Coupon = require("../models/Coupon");
const { EARN_RULES, OFFERS, tierFor, offerById } = require("../config/rewards");

// ── Why this file is written the way it is ──────────────────────────────────
// Points are money-adjacent, and the production database may be a standalone
// mongod, where multi-document transactions are unavailable. So every change
// is made safe with a single atomic document update plus the ledger's unique
// index, rather than with a transaction:
//
//   • Awarding   — insert the ledger row first. Its unique `source.key` makes
//                  a repeated event a no-op, so a retried webhook or a double
//                  tap can never pay twice.
//   • Redeeming  — debit first, with the balance guarded inside the same
//                  update. Two concurrent redemptions cannot both succeed.
//
// Nothing here ever trusts a points figure sent by the app.

const DUPLICATE_KEY = 11000;

// ── Referral codes ──────────────────────────────────────────────────────────
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeReferralCode() {
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `DRIFT-${out}`;
}

// Give the account a referral code if it has none. Retries on the (very
// unlikely) collision rather than handing back a duplicate.
async function ensureReferralCode(userId) {
  const user = await User.findById(userId).select("rewards.referralCode");
  if (!user) return null;
  if (user.rewards && user.rewards.referralCode) return user.rewards.referralCode;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeReferralCode();
    try {
      await User.updateOne(
        { _id: userId, "rewards.referralCode": { $in: [null, undefined] } },
        { $set: { "rewards.referralCode": code } },
      );
      const fresh = await User.findById(userId).select("rewards.referralCode");
      if (fresh && fresh.rewards && fresh.rewards.referralCode) return fresh.rewards.referralCode;
    } catch (err) {
      if (err.code !== DUPLICATE_KEY) throw err;
    }
  }
  return null;
}

// ── Awarding ────────────────────────────────────────────────────────────────
// Idempotent: the same sourceKey pays exactly once, ever.
// Returns { awarded: false } when the event had already been paid.
async function awardPoints({ userId, type, sourceKind = null, sourceId = null, sourceKey, meta = {} }) {
  const rule = EARN_RULES[type];
  if (!rule) throw new Error(`Unknown earn rule: ${type}`);
  if (!sourceKey) throw new Error("awardPoints requires a sourceKey for idempotency");

  const user = await User.findById(userId).select("rewards isActive");
  if (!user || user.isActive === false) return { awarded: false, reason: "no_such_user" };

  const points = rule.points;
  const balanceAfter = ((user.rewards && user.rewards.balance) || 0) + points;

  let entry;
  try {
    entry = await RewardTransaction.create({
      user: userId,
      type,
      points,
      balanceAfter,
      title: meta.title || rule.title,
      subtitle: meta.subtitle || rule.subtitle,
      source: { kind: sourceKind, id: sourceId, key: sourceKey },
    });
  } catch (err) {
    // Already paid for this exact event — the desired state already holds.
    if (err.code === DUPLICATE_KEY) return { awarded: false, reason: "already_awarded" };
    throw err;
  }

  const updated = await User.findByIdAndUpdate(
    userId,
    { $inc: { "rewards.balance": points, "rewards.lifetimeEarned": points } },
    { new: true, select: "rewards" },
  );

  // Keep the statement honest if a concurrent award landed in between.
  if (updated && updated.rewards.balance !== balanceAfter) {
    await RewardTransaction.collection.updateOne(
      { _id: entry._id },
      { $set: { balanceAfter: updated.rewards.balance } },
    );
  }

  return {
    awarded: true,
    points,
    balance: updated && updated.rewards ? updated.rewards.balance : balanceAfter,
  };
}

// ── Manual adjustments ──────────────────────────────────────────────────────
// For an arbitrary credit or clawback: a support fix, a goodwill grant, or a
// refund when a coupon could not be used. Unlike awardPoints the amount is not
// fixed by a rule, so the caller must be trusted — never expose this to guests.
// A clawback is guarded, so it can never drive the balance below zero.
async function adjustPoints({ userId, points, type = "adjustment", title, subtitle, sourceKey }) {
  const amount = Math.trunc(Number(points));
  if (!Number.isFinite(amount) || amount === 0) {
    return { ok: false, error: "points must be a non-zero whole number" };
  }
  if (!sourceKey) throw new Error("adjustPoints requires a sourceKey for idempotency");

  // Claim the movement atomically. A clawback larger than the balance fails
  // here rather than leaving a negative wallet behind.
  const filter = amount < 0
    ? { _id: userId, "rewards.balance": { $gte: -amount } }
    : { _id: userId };

  const inc = { "rewards.balance": amount, "rewards.lifetimeEarned": amount };

  const updated = await User.findOneAndUpdate(filter, { $inc: inc }, { new: true, select: "rewards" });
  if (!updated) return { ok: false, error: "Not enough points for this adjustment" };

  // Lifetime earnings only ever describe what was credited, so a clawback that
  // exceeds them floors at zero rather than going negative.
  if (updated.rewards.lifetimeEarned < 0) {
    await User.updateOne({ _id: userId }, { $set: { "rewards.lifetimeEarned": 0 } });
    updated.rewards.lifetimeEarned = 0;
  }

  try {
    await RewardTransaction.create({
      user: userId,
      type,
      points: amount,
      balanceAfter: updated.rewards.balance,
      title: title || (amount > 0 ? "Points added" : "Points removed"),
      subtitle: subtitle || null,
      source: { kind: "manual", id: null, key: sourceKey },
    });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) {
      // This adjustment was already recorded — undo the duplicate movement.
      await User.updateOne({ _id: userId }, { $inc: invert(inc) });
      return { ok: false, error: "already_adjusted" };
    }
    await User.updateOne({ _id: userId }, { $inc: invert(inc) });
    throw err;
  }

  return { ok: true, points: amount, balance: updated.rewards.balance };
}

const invert = (inc) =>
  Object.fromEntries(Object.entries(inc).map(([k, v]) => [k, -v]));

// ── Referrals ───────────────────────────────────────────────────────────────
// Attach a referrer to a new account. Refuses self-referral and re-attaching.
async function attachReferrer(userId, code) {
  if (!code) return { linked: false, reason: "no_code" };

  const referrer = await User.findOne({
    "rewards.referralCode": String(code).trim().toUpperCase(),
  }).select("_id");

  if (!referrer) return { linked: false, reason: "invalid_code" };
  if (referrer._id.equals(userId)) return { linked: false, reason: "self_referral" };

  const result = await User.updateOne(
    { _id: userId, "rewards.referredBy": null, "rewards.referralRewarded": false },
    { $set: { "rewards.referredBy": referrer._id } },
  );

  return result.modifiedCount > 0
    ? { linked: true, referrer: referrer._id }
    : { linked: false, reason: "already_referred" };
}

// Pay the referrer, once, after the referred guest's first completed booking.
async function settleReferral(guestId) {
  const guest = await User.findById(guestId).select(
    "rewards.referredBy rewards.referralRewarded name",
  );
  if (!guest || !guest.rewards || !guest.rewards.referredBy || guest.rewards.referralRewarded) {
    return { awarded: false };
  }

  // Claim the right to pay before paying, so two completions race safely.
  const claim = await User.updateOne(
    { _id: guestId, "rewards.referralRewarded": false },
    { $set: { "rewards.referralRewarded": true } },
  );
  if (claim.modifiedCount === 0) return { awarded: false };

  return awardPoints({
    userId: guest.rewards.referredBy,
    type: "referral",
    sourceKind: "user",
    sourceId: guestId,
    sourceKey: `referral:${guestId}`,
    meta: { subtitle: `${guest.name} completed their first booking` },
  });
}

// ── Redeeming ───────────────────────────────────────────────────────────────
async function redeemOffer({ userId, offerId }) {
  const offer = offerById(offerId);
  if (!offer) return { ok: false, error: "Unknown offer" };

  // Atomic debit: the balance condition and the decrement are one operation,
  // so a guest with 1000 points cannot spend them twice.
  const debited = await User.findOneAndUpdate(
    { _id: userId, "rewards.balance": { $gte: offer.cost } },
    { $inc: { "rewards.balance": -offer.cost } },
    { new: true, select: "rewards" },
  );

  if (!debited) return { ok: false, error: "Not enough points for this reward" };

  const expiresAt = new Date(Date.now() + offer.validDays * 24 * 60 * 60 * 1000);

  try {
    let coupon;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        coupon = await Coupon.create({
          code: Coupon.generateCode(),
          user: userId,
          offerId: offer.id,
          title: offer.title,
          discountPercent: offer.discountPercent,
          pointsSpent: offer.cost,
          expiresAt,
        });
        break;
      } catch (err) {
        if (err.code !== DUPLICATE_KEY || attempt === 4) throw err;
      }
    }

    await RewardTransaction.create({
      user: userId,
      type: "redemption",
      points: -offer.cost,
      balanceAfter: debited.rewards.balance,
      title: offer.title,
      subtitle: `Coupon ${coupon.code}`,
      source: { kind: "offer", id: coupon._id, key: `redemption:${coupon._id}` },
    });

    return { ok: true, coupon, balance: debited.rewards.balance };
  } catch (err) {
    // The points left the wallet but nothing was issued — put them back.
    await User.updateOne({ _id: userId }, { $inc: { "rewards.balance": offer.cost } });
    throw err;
  }
}

// ── Reading ─────────────────────────────────────────────────────────────────
async function getWallet(userId) {
  const referralCode = await ensureReferralCode(userId);
  const user = await User.findById(userId).select("rewards");
  const balance = (user && user.rewards && user.rewards.balance) || 0;
  const lifetimeEarned = (user && user.rewards && user.rewards.lifetimeEarned) || 0;

  const [activeCoupons, referredCount] = await Promise.all([
    Coupon.countDocuments({ user: userId, status: "active", expiresAt: { $gt: new Date() } }),
    User.countDocuments({ "rewards.referredBy": userId }),
  ]);

  return {
    balance,
    lifetimeEarned,
    tier: tierFor(lifetimeEarned),
    referralCode,
    referredCount,
    activeCoupons,
  };
}

// Rebuild the cached balance from the ledger. The ledger wins.
async function recomputeBalance(userId) {
  const rows = await RewardTransaction.find({ user: userId }).select("points type").lean();
  const balance = rows.reduce((sum, r) => sum + r.points, 0);

  // Credits add to lifetime earnings; clawbacks take back from them. A
  // redemption is spending, not un-earning, so it is left out entirely.
  const lifetimeEarned = rows.reduce((sum, r) => {
    if (r.points > 0) return sum + r.points;
    if (r.type === "redemption") return sum;
    return sum + r.points;
  }, 0);

  await User.updateOne(
    { _id: userId },
    {
      $set: {
        "rewards.balance": Math.max(0, balance),
        "rewards.lifetimeEarned": Math.max(0, lifetimeEarned),
      },
    },
  );
  return { balance, lifetimeEarned: Math.max(0, lifetimeEarned) };
}

module.exports = {
  OFFERS,
  ensureReferralCode,
  awardPoints,
  adjustPoints,
  attachReferrer,
  settleReferral,
  redeemOffer,
  getWallet,
  recomputeBalance,
};

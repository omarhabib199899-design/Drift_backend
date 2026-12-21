/* Integration test for the Drift rewards system. Runs against the LOCAL
   MongoDB only. Creates its own throwaway users and deletes them at the end. */
process.env.VERCEL = "1";          // keep server.js from binding a port
process.env.NODE_ENV = "test";     // silence morgan
require("dotenv").config();

const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");

const app = require("./src/server");
const User = require("./src/models/User");
const RewardTransaction = require("./src/models/RewardTransaction");
const Coupon = require("./src/models/Coupon");
const rewards = require("./src/services/rewardsService");
const { tierFor } = require("./src/config/rewards");

let pass = 0, fail = 0;
const ok = (name) => { pass++; console.log(`  PASS  ${name}`); };
const bad = (name, err) => { fail++; console.log(`  FAIL  ${name}\n        ${err.message}`); };
async function t(name, fn) { try { await fn(); ok(name); } catch (e) { bad(name, e); } }

const MARK = `rwtest_${Date.now()}`;
let server, base;

async function api(path, { token, method = "GET", body } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch (_) {}
  return { status: res.status, body: json };
}

async function makeGuest(tag) {
  const user = await User.create({
    name: `Test ${tag}`,
    email: `${MARK}_${tag}@example.com`,
    password: "Passw0rd!23",
    phone: "01000000000",
    role: "guest",
    isEmailVerified: true,
  });
  return { user, token: user.getSignedJwtToken() };
}

const balanceOf = async (id) =>
  (await User.findById(id).select("rewards")).rewards.balance;

(async () => {
  await new Promise((r) => mongoose.connection.once("connected", r));
  console.log(`\nDatabase: ${mongoose.connection.host}/${mongoose.connection.name}`);
  assert.ok(
    mongoose.connection.host.includes("localhost") || mongoose.connection.host.includes("127.0.0.1"),
    "REFUSING TO RUN: not a local database",
  );

  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Test server: ${base}\n`);

  const A = await makeGuest("alice");
  const B = await makeGuest("bob");

  // ── Wallet basics ────────────────────────────────────────────────────────
  console.log("Wallet");
  await t("new guest starts at zero, Bronze", async () => {
    const r = await api("/rewards/wallet", { token: A.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.data.balance, 0);
    assert.strictEqual(r.body.data.tier.key, "bronze");
  });

  await t("wallet issues a referral code", async () => {
    const r = await api("/rewards/wallet", { token: A.token });
    assert.match(r.body.data.referralCode, /^DRIFT-[A-Z2-9]{6}$/);
  });

  await t("referral code is stable across calls", async () => {
    const one = await api("/rewards/referral", { token: A.token });
    const two = await api("/rewards/referral", { token: A.token });
    assert.strictEqual(one.body.data.code, two.body.data.code);
  });

  await t("wallet requires a token", async () => {
    const r = await api("/rewards/wallet");
    assert.strictEqual(r.status, 401);
  });

  // ── Earning ──────────────────────────────────────────────────────────────
  console.log("\nEarning");
  await t("signup bonus credits 100", async () => {
    const r = await rewards.awardPoints({
      userId: A.user._id, type: "signup_bonus",
      sourceKind: "user", sourceId: A.user._id, sourceKey: `signup:${A.user._id}`,
    });
    assert.strictEqual(r.awarded, true);
    assert.strictEqual(await balanceOf(A.user._id), 100);
  });

  await t("the same event cannot pay twice", async () => {
    const r = await rewards.awardPoints({
      userId: A.user._id, type: "signup_bonus",
      sourceKind: "user", sourceId: A.user._id, sourceKey: `signup:${A.user._id}`,
    });
    assert.strictEqual(r.awarded, false);
    assert.strictEqual(r.reason, "already_awarded");
    assert.strictEqual(await balanceOf(A.user._id), 100);
  });

  await t("ten concurrent awards of one event pay once", async () => {
    const key = `race:${A.user._id}`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        rewards.awardPoints({ userId: A.user._id, type: "review", sourceKey: key })),
    );
    assert.strictEqual(results.filter((r) => r.awarded).length, 1);
    assert.strictEqual(await balanceOf(A.user._id), 125);
  });

  await t("an unknown earn rule is rejected", async () => {
    await assert.rejects(
      () => rewards.awardPoints({ userId: A.user._id, type: "free_money", sourceKey: "x" }),
      /Unknown earn rule/,
    );
  });

  await t("awarding without an idempotency key is refused", async () => {
    await assert.rejects(
      () => rewards.awardPoints({ userId: A.user._id, type: "review" }),
      /sourceKey/,
    );
  });

  await t("statement reads newest first and shows a running balance", async () => {
    const r = await api("/rewards/transactions", { token: A.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.total, 2);
    assert.strictEqual(r.body.data[0].type, "review");
    assert.strictEqual(r.body.data[0].balanceAfter, 125);
    assert.strictEqual(r.body.data[1].balanceAfter, 100);
  });

  await t("one guest never sees another's statement", async () => {
    const r = await api("/rewards/transactions", { token: B.token });
    assert.strictEqual(r.body.total, 0);
  });

  await t("the ledger is append-only", async () => {
    await assert.rejects(
      () => RewardTransaction.updateOne({ user: A.user._id }, { $set: { points: 999999 } }),
      /immutable/,
    );
  });

  // ── Redeeming ────────────────────────────────────────────────────────────
  console.log("\nRedeeming");
  await t("offers flag what the guest can afford", async () => {
    const r = await api("/rewards/offers", { token: A.token });
    assert.strictEqual(r.status, 200);
    const ten = r.body.data.offers.find((o) => o.id === "discount_10");
    assert.strictEqual(ten.cost, 1000);
    assert.strictEqual(ten.affordable, false);
  });

  await t("redeeming without the points is refused", async () => {
    const r = await api("/rewards/redeem", {
      token: A.token, method: "POST", body: { offerId: "discount_10" },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /Not enough points/);
    assert.strictEqual(await balanceOf(A.user._id), 125);
  });

  await t("an unknown offer is refused", async () => {
    const r = await api("/rewards/redeem", {
      token: A.token, method: "POST", body: { offerId: "discount_90" },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("redeem requires an offerId", async () => {
    const r = await api("/rewards/redeem", { token: A.token, method: "POST", body: {} });
    assert.strictEqual(r.status, 400);
  });

  await t("a funded guest receives a coupon and is debited", async () => {
    const topUp = await rewards.adjustPoints({
      userId: A.user._id, points: 875, title: "Support credit",
      sourceKey: `topup:${A.user._id}`,
    });
    assert.strictEqual(topUp.ok, true);
    const r = await api("/rewards/redeem", {
      token: A.token, method: "POST", body: { offerId: "discount_10" },
    });
    assert.strictEqual(r.status, 201);
    assert.match(r.body.data.coupon.code, /^DRIFT-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.strictEqual(r.body.data.coupon.discountPercent, 10);
    assert.strictEqual(r.body.data.balance, 0);
    assert.strictEqual(await balanceOf(A.user._id), 0);
  });

  await t("the redemption is written to the ledger as a debit", async () => {
    const row = await RewardTransaction.findOne({ user: A.user._id, type: "redemption" });
    assert.strictEqual(row.points, -1000);
    assert.strictEqual(row.balanceAfter, 0);
  });

  await t("points cannot be spent twice at the same instant", async () => {
    await User.updateOne({ _id: B.user._id }, { $set: { "rewards.balance": 1000 } });
    const results = await Promise.all([
      rewards.redeemOffer({ userId: B.user._id, offerId: "discount_10" }),
      rewards.redeemOffer({ userId: B.user._id, offerId: "discount_10" }),
    ]);
    assert.strictEqual(results.filter((r) => r.ok).length, 1, "both redemptions succeeded");
    assert.strictEqual(await balanceOf(B.user._id), 0);
    assert.strictEqual(await Coupon.countDocuments({ user: B.user._id }), 1);
  });

  await t("a guest sees only their own coupons", async () => {
    const mine = await api("/rewards/coupons", { token: A.token });
    assert.strictEqual(mine.body.count, 1);
    const theirs = await api("/rewards/coupons", { token: B.token });
    const codes = theirs.body.data.map((c) => c.code);
    assert.ok(!codes.includes(mine.body.data[0].code), "coupon leaked across accounts");
  });

  await t("a lapsed coupon reports as expired", async () => {
    await Coupon.updateOne(
      { user: A.user._id },
      { $set: { expiresAt: new Date(Date.now() - 86400000) } },
    );
    const r = await api("/rewards/coupons", { token: A.token });
    assert.strictEqual(r.body.data[0].status, "expired");
  });

  // ── Referrals ────────────────────────────────────────────────────────────
  console.log("\nReferrals");
  const aCode = (await api("/rewards/referral", { token: A.token })).body.data.code;

  await t("a guest cannot refer themselves", async () => {
    const r = await api("/rewards/referral/claim", {
      token: A.token, method: "POST", body: { code: aCode },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /cannot refer yourself/);
  });

  await t("an invalid code is refused", async () => {
    const r = await api("/rewards/referral/claim", {
      token: B.token, method: "POST", body: { code: "DRIFT-ZZZZZZ" },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /does not exist/);
  });

  await t("a valid code attaches, case-insensitively", async () => {
    const r = await api("/rewards/referral/claim", {
      token: B.token, method: "POST", body: { code: aCode.toLowerCase() },
    });
    assert.strictEqual(r.status, 200);
    const b = await User.findById(B.user._id).select("rewards.referredBy");
    assert.strictEqual(String(b.rewards.referredBy), String(A.user._id));
  });

  await t("a second code cannot replace the first", async () => {
    const r = await api("/rewards/referral/claim", {
      token: B.token, method: "POST", body: { code: aCode },
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /already attached/);
  });

  await t("the referrer is paid on the first completed booking", async () => {
    const before = await balanceOf(A.user._id);
    const r = await rewards.settleReferral(B.user._id);
    assert.strictEqual(r.awarded, true);
    assert.strictEqual(await balanceOf(A.user._id), before + 50);
  });

  await t("the referrer is not paid a second time", async () => {
    const before = await balanceOf(A.user._id);
    const r = await rewards.settleReferral(B.user._id);
    assert.strictEqual(r.awarded, false);
    assert.strictEqual(await balanceOf(A.user._id), before);
  });

  await t("referral stats count joins and payouts", async () => {
    const r = await api("/rewards/referral", { token: A.token });
    assert.strictEqual(r.body.data.joined, 1);
    assert.strictEqual(r.body.data.rewarded, 1);
    assert.strictEqual(r.body.data.pointsPerReferral, 50);
  });

  console.log("\nManual adjustments");
  await t("a clawback larger than the balance is refused", async () => {
    const before = await balanceOf(A.user._id);
    const r = await rewards.adjustPoints({
      userId: A.user._id, points: -(before + 1), sourceKey: `claw:${MARK}:1`,
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(await balanceOf(A.user._id), before);
  });

  await t("the same adjustment cannot be applied twice", async () => {
    const key = `twice:${MARK}`;
    const first = await rewards.adjustPoints({ userId: A.user._id, points: 10, sourceKey: key });
    const before = await balanceOf(A.user._id);
    const second = await rewards.adjustPoints({ userId: A.user._id, points: 10, sourceKey: key });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(second.ok, false);
    assert.strictEqual(await balanceOf(A.user._id), before);
  });

  await t("a clawback reverses a credit exactly, tier progress included", async () => {
    const before = await User.findById(A.user._id).select("rewards");
    await rewards.adjustPoints({
      userId: A.user._id, points: -10, type: "refund", sourceKey: `rev:${MARK}`,
    });
    const after = await User.findById(A.user._id).select("rewards");
    assert.strictEqual(after.rewards.balance, before.rewards.balance - 10);
    assert.strictEqual(after.rewards.lifetimeEarned, before.rewards.lifetimeEarned - 10);
  });

  await t("spending points does not cost tier progress", async () => {
    const before = await User.findById(B.user._id).select("rewards");
    await rewards.adjustPoints({
      userId: B.user._id, points: 1000, sourceKey: `tierkeep:${MARK}`,
    });
    const funded = await User.findById(B.user._id).select("rewards");
    const r = await rewards.redeemOffer({ userId: B.user._id, offerId: "discount_10" });
    assert.strictEqual(r.ok, true);
    const after = await User.findById(B.user._id).select("rewards");
    assert.strictEqual(after.rewards.balance, before.rewards.balance);
    assert.strictEqual(after.rewards.lifetimeEarned, funded.rewards.lifetimeEarned);
  });

  await t("a zero adjustment is refused", async () => {
    const r = await rewards.adjustPoints({ userId: A.user._id, points: 0, sourceKey: "z" });
    assert.strictEqual(r.ok, false);
  });

  // ── Tiers and repair ─────────────────────────────────────────────────────
  console.log("\nTiers and repair");
  await t("tier follows lifetime earnings, not the balance", async () => {
    assert.strictEqual(tierFor(0).key, "bronze");
    assert.strictEqual(tierFor(1999).key, "bronze");
    assert.strictEqual(tierFor(2000).key, "silver");
    assert.strictEqual(tierFor(6000).key, "gold");
    assert.strictEqual(tierFor(15000).key, "platinum");
    assert.strictEqual(tierFor(2500).next.pointsAway, 3500);
    assert.strictEqual(tierFor(15000).next, null);
  });

  await t("a spent-down guest keeps their tier", async () => {
    const r = await api("/rewards/wallet", { token: A.token });
    assert.strictEqual(r.body.data.balance, 50);
    assert.strictEqual(r.body.data.lifetimeEarned, 1050);
    assert.strictEqual(r.body.data.tier.key, "bronze");
  });

  await t("a tampered cached balance is repaired from the ledger", async () => {
    await User.updateOne({ _id: A.user._id }, { $set: { "rewards.balance": 999999 } });
    const r = await rewards.recomputeBalance(A.user._id);
    assert.strictEqual(r.balance, 50);    // 100 + 25 + 875 + 50 - 1000
    assert.strictEqual(r.lifetimeEarned, 1050);
    assert.strictEqual(await balanceOf(A.user._id), 50);
  });

  // ── Teardown ─────────────────────────────────────────────────────────────
  const ids = [A.user._id, B.user._id];
  await Promise.all([
    User.deleteMany({ _id: { $in: ids } }),
    RewardTransaction.deleteMany({ user: { $in: ids } }),
    Coupon.deleteMany({ user: { $in: ids } }),
  ]);
  console.log("\nTest data removed.");

  console.log(`\n${pass} passed, ${fail} failed\n`);
  server.close();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error("\nTEST HARNESS CRASHED:", err);
  process.exit(1);
});

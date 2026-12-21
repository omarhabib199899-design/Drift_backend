/* End-to-end check of the earn path the client actually asked for:
   completing a booking pays the guest, and pays their referrer once.
   LOCAL MongoDB only. */
process.env.VERCEL = "1";
process.env.NODE_ENV = "test";
require("dotenv").config();

const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");

const app = require("./src/server");
const User = require("./src/models/User");
const Resort = require("./src/models/Resort");
const Activity = require("./src/models/Activity");
const Booking = require("./src/models/Booking");
const RewardTransaction = require("./src/models/RewardTransaction");
const Coupon = require("./src/models/Coupon");
const rewards = require("./src/services/rewardsService");

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  PASS  ${n}`); };
const bad = (n, e) => { fail++; console.log(`  FAIL  ${n}\n        ${e.message}`); };
async function t(n, fn) { try { await fn(); ok(n); } catch (e) { bad(n, e); } }

const MARK = `bktest_${Date.now()}`;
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

const wallet = async (id) => (await User.findById(id).select("rewards")).rewards;

(async () => {
  await new Promise((r) => mongoose.connection.once("connected", r));
  assert.ok(
    mongoose.connection.host.includes("localhost") || mongoose.connection.host.includes("127.0.0.1"),
    "REFUSING TO RUN: not a local database",
  );
  console.log(`\nDatabase: ${mongoose.connection.host}/${mongoose.connection.name}`);

  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;

  // ── Fixtures ─────────────────────────────────────────────────────────────
  const resort = await Resort.create({
    name: `Test Resort ${MARK}`,
    description: "A resort created by the rewards integration test.",
    location: { address: "1 Test St", city: "Cairo", country: "Egypt" },
  });

  const otherResort = await Resort.create({
    name: `Other Resort ${MARK}`,
    description: "A second resort, used to check authorisation.",
    location: { address: "2 Test St", city: "Cairo", country: "Egypt" },
  });

  const activity = await Activity.create({
    resort: resort._id,
    name: "Test Dive",
    description: "An activity created by the rewards integration test.",
    price: 100,
    duration: 60,
  });

  const mk = async (tag, extra = {}) => {
    const u = await User.create({
      name: `Test ${tag}`,
      email: `${MARK}_${tag}@example.com`,
      password: "Passw0rd!23",
      phone: "01000000000",
      role: "guest",
      isEmailVerified: true,
      ...extra,
    });
    return { user: u, token: u.getSignedJwtToken() };
  };

  const referrer = await mk("referrer");
  const guest = await mk("guest");
  const admin = await mk("admin", { role: "resort_admin", resort: resort._id });
  const wrongAdmin = await mk("wrongadmin", { role: "resort_admin", resort: otherResort._id });

  const newBooking = async () =>
    Booking.create({
      guest: guest.user._id,
      resort: resort._id,
      activity: activity._id,
      checkInDate: new Date(),
      checkOutDate: new Date(Date.now() + 86400000),
      roomNumber: "101",
      activityDate: new Date(),
      activityTime: "10:00",
      participants: 1,
      pricePerPerson: 100,
      totalAmount: 100,
      status: "confirmed",
      paymentStatus: "paid",
    });

  const bookingIds = [];
  const track = async () => { const b = await newBooking(); bookingIds.push(b._id); return b; };

  console.log("\nCompleting a booking");

  const b1 = await track();
  await t("a pending booking cannot be completed", async () => {
    await Booking.updateOne({ _id: b1._id }, { $set: { status: "pending" } });
    const r = await api(`/bookings/${b1._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual(r.status, 400);
    await Booking.updateOne({ _id: b1._id }, { $set: { status: "confirmed" } });
  });

  await t("an admin of another resort cannot complete it", async () => {
    const r = await api(`/bookings/${b1._id}/complete`, { token: wrongAdmin.token, method: "PUT" });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await wallet(guest.user._id)).balance, 0);
  });

  await t("a guest cannot complete their own booking", async () => {
    const r = await api(`/bookings/${b1._id}/complete`, { token: guest.token, method: "PUT" });
    assert.ok(r.status === 403 || r.status === 401, `got ${r.status}`);
  });

  await t("completing a booking pays the guest 100 points", async () => {
    const r = await api(`/bookings/${b1._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.data.status, "completed");
    const w = await wallet(guest.user._id);
    assert.strictEqual(w.balance, 100);
    assert.strictEqual(w.lifetimeEarned, 100);
  });

  await t("the statement names the booking", async () => {
    const row = await RewardTransaction.findOne({
      user: guest.user._id, type: "booking_completed",
    });
    assert.strictEqual(String(row.source.id), String(b1._id));
    assert.strictEqual(row.source.key, `booking:${b1._id}`);
    assert.strictEqual(row.points, 100);
  });

  await t("completing the same booking again pays nothing", async () => {
    await Booking.updateOne({ _id: b1._id }, { $set: { status: "confirmed" } });
    const r = await api(`/bookings/${b1._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await wallet(guest.user._id)).balance, 100);
    assert.strictEqual(
      await RewardTransaction.countDocuments({ user: guest.user._id, type: "booking_completed" }),
      1,
    );
  });

  await t("a second booking pays again", async () => {
    const b2 = await track();
    const r = await api(`/bookings/${b2._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await wallet(guest.user._id)).balance, 200);
  });

  console.log("\nReferral settled by a real booking");

  await t("the referrer is paid when their guest's first booking completes", async () => {
    const code = await rewards.ensureReferralCode(referrer.user._id);
    const friend = await mk("friend");
    const claim = await api("/rewards/referral/claim", {
      token: friend.token, method: "POST", body: { code },
    });
    assert.strictEqual(claim.status, 200);
    assert.strictEqual((await wallet(referrer.user._id)).balance, 0);

    const fb = await Booking.create({
      guest: friend.user._id, resort: resort._id, activity: activity._id,
      checkInDate: new Date(), checkOutDate: new Date(Date.now() + 86400000),
      roomNumber: "202", activityDate: new Date(), activityTime: "12:00",
      participants: 1, pricePerPerson: 100, totalAmount: 100,
      status: "confirmed", paymentStatus: "paid",
    });
    bookingIds.push(fb._id);

    const r = await api(`/bookings/${fb._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual(r.status, 200);

    assert.strictEqual((await wallet(friend.user._id)).balance, 100, "friend not paid");
    assert.strictEqual((await wallet(referrer.user._id)).balance, 50, "referrer not paid");
  });

  await t("the referrer is not paid again on the friend's next booking", async () => {
    const friend = await User.findOne({ email: `${MARK}_friend@example.com` });
    const fb2 = await Booking.create({
      guest: friend._id, resort: resort._id, activity: activity._id,
      checkInDate: new Date(), checkOutDate: new Date(Date.now() + 86400000),
      roomNumber: "203", activityDate: new Date(), activityTime: "14:00",
      participants: 1, pricePerPerson: 100, totalAmount: 100,
      status: "confirmed", paymentStatus: "paid",
    });
    bookingIds.push(fb2._id);

    await api(`/bookings/${fb2._id}/complete`, { token: admin.token, method: "PUT" });
    assert.strictEqual((await wallet(referrer.user._id)).balance, 50);
    assert.strictEqual((await wallet(friend._id)).balance, 200);
  });

  // ── Teardown ─────────────────────────────────────────────────────────────
  const users = await User.find({ email: new RegExp(`^${MARK}_`) }).select("_id");
  const ids = users.map((u) => u._id);
  await Promise.all([
    User.deleteMany({ _id: { $in: ids } }),
    RewardTransaction.deleteMany({ user: { $in: ids } }),
    Coupon.deleteMany({ user: { $in: ids } }),
    Booking.deleteMany({ _id: { $in: bookingIds } }),
    Activity.deleteOne({ _id: activity._id }),
    Resort.deleteMany({ _id: { $in: [resort._id, otherResort._id] } }),
  ]);
  const leftovers = await Booking.countDocuments({ resort: resort._id });
  console.log(`\nTest data removed (stray bookings: ${leftovers}).`);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  server.close();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error("\nTEST HARNESS CRASHED:", err); process.exit(1); });

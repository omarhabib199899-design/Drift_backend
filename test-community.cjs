/* Integration test for the Drift community feed. LOCAL MongoDB only.
   Covers the feed, posting with photos, likes, comments, reporting and the
   moderation boundary between resorts. */
process.env.VERCEL = "1";
process.env.NODE_ENV = "test";
require("dotenv").config();

const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");

const app = require("./src/server");
const User = require("./src/models/User");
const Resort = require("./src/models/Resort");
const Post = require("./src/models/Post");
const Comment = require("./src/models/Comment");
const Like = require("./src/models/Like");
const Report = require("./src/models/Report");
const { findPhoto } = require("./src/utils/photoStore");

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  PASS  ${n}`); };
const bad = (n, e) => { fail++; console.log(`  FAIL  ${n}\n        ${e.message}`); };
async function t(n, fn) { try { await fn(); ok(n); } catch (e) { bad(n, e); } }

const MARK = `cmtest_${Date.now()}`;
let server, base;

async function api(path, { token, method = "GET", body, form, raw } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (!form) headers["Content-Type"] = "application/json";

  const res = await fetch(`${base}/api${path}`, {
    method,
    headers,
    body: form || (body ? JSON.stringify(body) : undefined),
  });

  if (raw) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), res };
  let json = null;
  try { json = await res.json(); } catch (_) {}
  return { status: res.status, body: json };
}

// A one-pixel PNG, so the upload path is exercised with a real image.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
  const resortA = await Resort.create({
    name: `Resort A ${MARK}`, description: "Community test resort A.",
    location: { address: "1 A St", city: "Cairo", country: "Egypt" },
  });
  const resortB = await Resort.create({
    name: `Resort B ${MARK}`, description: "Community test resort B.",
    location: { address: "2 B St", city: "Cairo", country: "Egypt" },
  });

  const mk = async (tag, extra = {}) => {
    const u = await User.create({
      name: `Test ${tag}`, email: `${MARK}_${tag}@example.com`,
      password: "Passw0rd!23", phone: "01000000000",
      role: "guest", isEmailVerified: true, ...extra,
    });
    return { user: u, token: u.getSignedJwtToken() };
  };

  const alice = await mk("alice");
  const bob = await mk("bob");
  const adminA = await mk("adminA", { role: "resort_admin", resort: resortA._id });
  const adminB = await mk("adminB", { role: "resort_admin", resort: resortB._id });
  const superAdmin = await mk("super", { role: "super_admin" });

  let postId, photoId, commentId;

  // ── Posting ──────────────────────────────────────────────────────────────
  console.log("\nPosting");

  await t("the feed needs a signed-in guest", async () => {
    const r = await api("/community/posts");
    assert.strictEqual(r.status, 401);
  });

  await t("an empty post is refused", async () => {
    const r = await api("/community/posts", {
      token: alice.token, method: "POST", body: { body: "   " },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("a post with text is created", async () => {
    const r = await api("/community/posts", {
      token: alice.token, method: "POST",
      body: { body: "The reef dive this morning was unreal.", resort: String(resortA._id) },
    });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.data.author.name, "Test alice");
    assert.strictEqual(r.body.data.author.isYou, true);
    assert.strictEqual(r.body.data.resort.name, `Resort A ${MARK}`);
    assert.strictEqual(r.body.data.likeCount, 0);
    postId = r.body.data._id;
  });

  await t("a post naming a resort that does not exist is refused", async () => {
    const r = await api("/community/posts", {
      token: alice.token, method: "POST",
      body: { body: "Nowhere", resort: "507f1f77bcf86cd799439011" },
    });
    assert.strictEqual(r.status, 404);
  });

  await t("a malformed resort id is refused", async () => {
    const r = await api("/community/posts", {
      token: alice.token, method: "POST", body: { body: "Hi", resort: "not-an-id" },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("a post carries a photo that reads back", async () => {
    const form = new FormData();
    form.set("body", "Sunset from the pier.");
    form.set("resort", String(resortA._id));
    form.set("photos", new Blob([PNG], { type: "image/png" }), "pier.png");

    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.data.photos.length, 1);
    photoId = r.body.data.photos[0].id;

    const img = await api(`/community/photos/${photoId}`, { token: bob.token, raw: true });
    assert.strictEqual(img.status, 200);
    assert.strictEqual(img.res.headers.get("content-type"), "image/png");
    assert.ok(img.buffer.equals(PNG), "photo bytes differ");
  });

  await t("a photo is not served to a stranger without a token", async () => {
    const img = await api(`/community/photos/${photoId}`, { raw: true });
    assert.strictEqual(img.status, 401);
  });

  await t("a non-image upload is refused", async () => {
    const form = new FormData();
    form.set("body", "Here is a script");
    form.set("photos", new Blob([Buffer.from("alert(1)")], { type: "text/javascript" }), "x.js");
    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    assert.strictEqual(r.status, 400);
  });

  await t("the feed shows both posts, newest first", async () => {
    const r = await api("/community/posts", { token: bob.token });
    assert.strictEqual(r.status, 200);
    const mine = r.body.data.filter((p) => p.author.name === "Test alice");
    assert.strictEqual(mine.length, 2);
    assert.ok(
      new Date(mine[0].createdAt) >= new Date(mine[1].createdAt),
      "feed is not newest first",
    );
    assert.strictEqual(mine[0].author.isYou, false, "isYou leaked to another reader");
  });

  await t("the feed can be narrowed to one resort", async () => {
    const r = await api(`/community/posts?resort=${resortB._id}`, { token: bob.token });
    assert.strictEqual(r.body.data.length, 0);
  });

  console.log("\nPlaces");

  await t("a post can carry a pinned place", async () => {
    const form = new FormData();
    form.set("body", "Lunch here.");
    form.set("placeLabel", "Blue Lagoon jetty");
    form.set("placeLat", "27.9158");
    form.set("placeLng", "34.3300");

    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.data.place.label, "Blue Lagoon jetty");
    assert.strictEqual(r.body.data.place.lat, 27.9158);
    assert.strictEqual(r.body.data.place.lng, 34.33);
  });

  await t("a post without a place reports none", async () => {
    const r = await api("/community/posts", {
      token: alice.token, method: "POST", body: { body: "No location on this one." },
    });
    assert.strictEqual(r.body.data.place, null);
  });

  await t("half a pin is dropped rather than stored", async () => {
    const form = new FormData();
    form.set("body", "Only a latitude.");
    form.set("placeLat", "27.9158");

    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.data.place, null, "a one-sided pin was stored");
  });

  await t("a pin outside the real world is refused", async () => {
    const form = new FormData();
    form.set("body", "Off the map.");
    form.set("placeLat", "999");
    form.set("placeLng", "34.33");

    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    // Out of range never becomes a stored coordinate, whether it is rejected
    // outright or simply ignored.
    if (r.status === 201) assert.strictEqual(r.body.data.place, null);
    else assert.strictEqual(r.status, 400);
  });

  await t("a label with no pin is still kept", async () => {
    const form = new FormData();
    form.set("body", "Somewhere near the pool.");
    form.set("placeLabel", "By the main pool");

    const r = await api("/community/posts", { token: alice.token, method: "POST", form });
    assert.strictEqual(r.body.data.place.label, "By the main pool");
    assert.strictEqual(r.body.data.place.lat, null);
  });

  await t("the place survives a round trip through the feed", async () => {
    const feed = await api("/community/posts", { token: bob.token });
    const pinned = feed.body.data.find((p) => p.place && p.place.lat === 27.9158);
    assert.ok(pinned, "the pinned post is not in the feed");
    assert.strictEqual(pinned.place.label, "Blue Lagoon jetty");
  });

  // ── Likes ────────────────────────────────────────────────────────────────
  console.log("\nLikes");

  await t("a like registers once", async () => {
    const r = await api(`/community/posts/${postId}/like`, { token: bob.token, method: "POST" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.data.likeCount, 1);
    assert.strictEqual(r.body.data.likedByMe, true);
  });

  await t("liking twice does not count twice", async () => {
    const r = await api(`/community/posts/${postId}/like`, { token: bob.token, method: "POST" });
    assert.strictEqual(r.body.data.likeCount, 1);
    assert.strictEqual(await Like.countDocuments({ post: postId }), 1);
  });

  await t("five simultaneous likes from one guest count once", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api(`/community/posts/${postId}/like`, { token: alice.token, method: "POST" })),
    );
    assert.ok(results.every((r) => r.status === 200));
    const post = await Post.findById(postId).select("likeCount");
    assert.strictEqual(post.likeCount, 2, `likeCount is ${post.likeCount}, expected 2`);
  });

  await t("the feed tells each reader what they liked", async () => {
    const forBob = await api("/community/posts", { token: bob.token });
    const forOther = await api("/community/posts", { token: adminB.token });
    const bobSees = forBob.body.data.find((p) => p._id === postId);
    const otherSees = forOther.body.data.find((p) => p._id === postId);
    assert.strictEqual(bobSees.likedByMe, true);
    assert.strictEqual(otherSees.likedByMe, false);
  });

  await t("unliking takes the like back", async () => {
    const r = await api(`/community/posts/${postId}/like`, { token: bob.token, method: "DELETE" });
    assert.strictEqual(r.body.data.likedByMe, false);
    assert.strictEqual(r.body.data.likeCount, 1);
  });

  await t("unliking what was never liked changes nothing", async () => {
    const r = await api(`/community/posts/${postId}/like`, { token: adminB.token, method: "DELETE" });
    assert.strictEqual(r.body.data.likeCount, 1);
    const post = await Post.findById(postId).select("likeCount");
    assert.strictEqual(post.likeCount, 1, "counter went negative");
  });

  // ── Comments ─────────────────────────────────────────────────────────────
  console.log("\nComments");

  await t("an empty comment is refused", async () => {
    const r = await api(`/community/posts/${postId}/comments`, {
      token: bob.token, method: "POST", body: { body: "  " },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("a comment is added and counted", async () => {
    const r = await api(`/community/posts/${postId}/comments`, {
      token: bob.token, method: "POST", body: { body: "Which boat did you take?" },
    });
    assert.strictEqual(r.status, 201);
    commentId = r.body.data._id;
    const post = await Post.findById(postId).select("commentCount");
    assert.strictEqual(post.commentCount, 1);
  });

  await t("comments read back oldest first with their authors", async () => {
    await api(`/community/posts/${postId}/comments`, {
      token: alice.token, method: "POST", body: { body: "The blue one." },
    });
    const r = await api(`/community/posts/${postId}/comments`, { token: bob.token });
    assert.strictEqual(r.body.total, 2);
    assert.strictEqual(r.body.data[0].body, "Which boat did you take?");
    assert.strictEqual(r.body.data[0].author.isYou, true);
    assert.strictEqual(r.body.data[1].author.name, "Test alice");
    assert.strictEqual(r.body.data[1].canDelete, false);
  });

  await t("a guest cannot delete another guest's comment", async () => {
    const theirs = await Comment.findOne({ post: postId, author: alice.user._id });
    const r = await api(`/community/comments/${theirs._id}`, {
      token: bob.token, method: "DELETE",
    });
    assert.strictEqual(r.status, 403);
  });

  await t("a guest can delete their own comment, and the count drops", async () => {
    const r = await api(`/community/comments/${commentId}`, { token: bob.token, method: "DELETE" });
    assert.strictEqual(r.status, 200);
    const post = await Post.findById(postId).select("commentCount");
    assert.strictEqual(post.commentCount, 1);
    const gone = await Comment.findById(commentId);
    assert.strictEqual(gone.body, "", "comment text was kept after deletion");
  });

  await t("a deleted comment is out of the thread", async () => {
    const r = await api(`/community/posts/${postId}/comments`, { token: bob.token });
    assert.strictEqual(r.body.total, 1);
  });

  // ── Reporting and moderation ─────────────────────────────────────────────
  console.log("\nReporting and moderation");

  await t("a guest cannot report their own post", async () => {
    const r = await api(`/community/posts/${postId}/report`, {
      token: alice.token, method: "POST", body: { reason: "spam" },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("a report is recorded", async () => {
    const r = await api(`/community/posts/${postId}/report`, {
      token: bob.token, method: "POST", body: { reason: "spam", note: "Posted this four times" },
    });
    assert.strictEqual(r.status, 201);
    const post = await Post.findById(postId).select("reportCount");
    assert.strictEqual(post.reportCount, 1);
  });

  await t("the same guest cannot report twice", async () => {
    await api(`/community/posts/${postId}/report`, {
      token: bob.token, method: "POST", body: { reason: "spam" },
    });
    const post = await Post.findById(postId).select("reportCount");
    assert.strictEqual(post.reportCount, 1);
  });

  await t("a guest cannot open the moderation queue", async () => {
    const r = await api("/community/moderation/queue", { token: bob.token });
    assert.strictEqual(r.status, 403);
  });

  await t("the resort's own admin sees the reported post", async () => {
    const r = await api("/community/moderation/queue", { token: adminA.token });
    assert.strictEqual(r.status, 200);
    const row = r.body.data.find((p) => p._id === postId);
    assert.ok(row, "reported post missing from the queue");
    assert.strictEqual(row.reportCount, 1);
    assert.strictEqual(row.reports[0].reason, "spam");
    assert.strictEqual(row.reports[0].note, "Posted this four times");
  });

  await t("another resort's admin does not see it", async () => {
    const r = await api("/community/moderation/queue", { token: adminB.token });
    assert.ok(!r.body.data.some((p) => p._id === postId), "post leaked across resorts");
  });

  await t("another resort's admin cannot hide it", async () => {
    const r = await api(`/community/moderation/posts/${postId}`, {
      token: adminB.token, method: "PUT", body: { action: "hide" },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await Post.findById(postId)).status, "visible");
  });

  await t("an unknown action is refused", async () => {
    const r = await api(`/community/moderation/posts/${postId}`, {
      token: adminA.token, method: "PUT", body: { action: "delete_everything" },
    });
    assert.strictEqual(r.status, 400);
  });

  await t("the resort's admin can hide it", async () => {
    const r = await api(`/community/moderation/posts/${postId}`, {
      token: adminA.token, method: "PUT", body: { action: "hide", reason: "Duplicate spam" },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.data.status, "hidden");
  });

  await t("a hidden post leaves the feed", async () => {
    const r = await api("/community/posts", { token: bob.token });
    assert.ok(!r.body.data.some((p) => p._id === postId));
  });

  await t("a hidden post is invisible to guests but readable by its moderator", async () => {
    const asGuest = await api(`/community/posts/${postId}`, { token: bob.token });
    assert.strictEqual(asGuest.status, 404);
    const asModerator = await api(`/community/posts/${postId}`, { token: adminA.token });
    assert.strictEqual(asModerator.status, 200);
  });

  await t("hiding settles the open reports", async () => {
    const open = await Report.countDocuments({ target: postId, status: "open" });
    assert.strictEqual(open, 0);
    const actioned = await Report.countDocuments({ target: postId, status: "actioned" });
    assert.strictEqual(actioned, 1);
  });

  await t("a hidden post cannot be liked or commented on", async () => {
    const like = await api(`/community/posts/${postId}/like`, { token: adminB.token, method: "POST" });
    assert.strictEqual(like.status, 404);
    const comment = await api(`/community/posts/${postId}/comments`, {
      token: adminB.token, method: "POST", body: { body: "Still here?" },
    });
    assert.strictEqual(comment.status, 404);
  });

  await t("a super admin can restore it", async () => {
    const r = await api(`/community/moderation/posts/${postId}`, {
      token: superAdmin.token, method: "PUT", body: { action: "restore" },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.data.status, "visible");
    const feed = await api("/community/posts", { token: bob.token });
    assert.ok(feed.body.data.some((p) => p._id === postId));
  });

  // ── Deleting ─────────────────────────────────────────────────────────────
  console.log("\nDeleting");

  await t("a guest cannot delete another guest's post", async () => {
    const r = await api(`/community/posts/${postId}`, { token: bob.token, method: "DELETE" });
    assert.strictEqual(r.status, 403);
  });

  await t("deleting a post takes its photo out of storage too", async () => {
    const withPhoto = await Post.findOne({ author: alice.user._id, "photos.0": { $exists: true } });
    assert.ok(await findPhoto(withPhoto.photos[0].fileId), "photo missing before delete");

    const r = await api(`/community/posts/${withPhoto._id}`, {
      token: alice.token, method: "DELETE",
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(await findPhoto(withPhoto.photos[0].fileId), null, "photo still stored");

    const after = await Post.findById(withPhoto._id);
    assert.strictEqual(after.status, "removed");
    assert.strictEqual(after.body, "");
  });

  await t("a removed post is gone from the feed and cannot be reopened", async () => {
    const removed = await Post.findOne({ author: alice.user._id, status: "removed" });
    const feed = await api("/community/posts", { token: bob.token });
    assert.ok(!feed.body.data.some((p) => p._id === String(removed._id)));
    const r = await api(`/community/posts/${removed._id}`, { token: adminA.token });
    assert.strictEqual(r.status, 404);
  });

  await t("a resort admin can remove a post in their own resort", async () => {
    const r = await api(`/community/posts/${postId}`, {
      token: adminA.token, method: "DELETE", body: { reason: "Repeated spam" },
    });
    assert.strictEqual(r.status, 200);
    const post = await Post.findById(postId);
    assert.strictEqual(post.status, "removed");
    assert.strictEqual(String(post.moderation.by), String(adminA.user._id));
    assert.strictEqual(post.moderation.reason, "Repeated spam");
  });

  // ── Teardown ─────────────────────────────────────────────────────────────
  const users = await User.find({ email: new RegExp(`^${MARK}_`) }).select("_id");
  const ids = users.map((u) => u._id);
  const posts = await Post.find({ author: { $in: ids } }).select("_id photos");

  const { deletePhoto } = require("./src/utils/photoStore");
  for (const p of posts) {
    for (const ph of p.photos || []) await deletePhoto(ph.fileId);
  }

  await Promise.all([
    User.deleteMany({ _id: { $in: ids } }),
    Post.deleteMany({ author: { $in: ids } }),
    Comment.deleteMany({ post: { $in: posts.map((p) => p._id) } }),
    Like.deleteMany({ post: { $in: posts.map((p) => p._id) } }),
    Report.deleteMany({ target: { $in: posts.map((p) => p._id) } }),
    Resort.deleteMany({ _id: { $in: [resortA._id, resortB._id] } }),
  ]);
  console.log(`\nTest data removed (${posts.length} posts, ${ids.length} users).`);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  server.close();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error("\nTEST HARNESS CRASHED:", err); process.exit(1); });

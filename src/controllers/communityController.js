const mongoose = require("mongoose");
const asyncHandler = require("../utils/asyncHandler");
const ErrorResponse = require("../utils/errorResponse");
const Post = require("../models/Post");
const Comment = require("../models/Comment");
const Like = require("../models/Like");
const Report = require("../models/Report");
const Resort = require("../models/Resort");
const { savePhoto, openPhoto, findPhoto, deletePhoto } = require("../utils/photoStore");

const DUPLICATE_KEY = 11000;
const MAX_PHOTOS = 4;

// ── Shaping ─────────────────────────────────────────────────────────────────
// What a post looks like to a reader. Moderation notes are deliberately left
// out: a guest is told their post was taken down, not who did it or why in our
// internal words.
function shapePost(post, { likedIds = new Set(), viewer } = {}) {
  const author = post.author || {};
  const isOwn = viewer && String(author._id || author) === String(viewer._id);

  return {
    _id: post._id,
    body: post.body,
    photos: (post.photos || []).map((p) => ({ id: p.fileId })),
    author: {
      _id: author._id || author,
      name: author.name || "A guest",
      isYou: Boolean(isOwn),
    },
    resort: post.resort ? { _id: post.resort._id || post.resort, name: post.resort.name } : null,
    place:
      post.place && (post.place.label || typeof post.place.lat === "number")
        ? { label: post.place.label, lat: post.place.lat, lng: post.place.lng }
        : null,
    likeCount: post.likeCount || 0,
    commentCount: post.commentCount || 0,
    likedByMe: likedIds.has(String(post._id)),
    status: post.status,
    createdAt: post.createdAt,
    canDelete: Boolean(isOwn) || (viewer && viewer.role !== "guest"),
  };
}

// A pin sent with a post. Both coordinates must be real numbers in range, or
// the pin is dropped: half a coordinate is worse than none, because it would
// put the post at the equator.
function readPlace(body = {}) {
  const label = typeof body.placeLabel === "string" ? body.placeLabel.trim().slice(0, 120) : "";
  const lat = Number(body.placeLat);
  const lng = Number(body.placeLng);

  const pinned =
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
    body.placeLat !== "" && body.placeLng !== "" &&
    body.placeLat !== undefined && body.placeLng !== undefined;

  if (!pinned && !label) return null;
  return {
    label: label || null,
    lat: pinned ? lat : null,
    lng: pinned ? lng : null,
  };
}

// Which posts in this page the reader has already liked — one query, not one
// per row.
async function likedSet(userId, posts) {
  if (!posts.length) return new Set();
  const likes = await Like.find({
    user: userId,
    post: { $in: posts.map((p) => p._id) },
  }).select("post").lean();
  return new Set(likes.map((l) => String(l.post)));
}

// A resort admin moderates their own resort's posts; a super admin, all of
// them. A guest may only remove their own.
function mayModerate(user, post) {
  if (user.role === "super_admin") return true;
  if (user.role !== "resort_admin" || !user.resort) return false;
  return Boolean(post.resort) && String(post.resort._id || post.resort) === String(user.resort);
}

// ── Feed ────────────────────────────────────────────────────────────────────
// @route   GET /api/community/posts
// @access  Private
exports.getFeed = asyncHandler(async (req, res, next) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 10));

  const filter = { status: "visible" };

  if (req.query.resort) {
    if (!mongoose.isValidObjectId(req.query.resort)) {
      return next(new ErrorResponse("Invalid resort id", 400));
    }
    filter.resort = req.query.resort;
  }

  if (req.query.author) {
    if (!mongoose.isValidObjectId(req.query.author)) {
      return next(new ErrorResponse("Invalid author id", 400));
    }
    filter.author = req.query.author;
  }

  const [posts, total] = await Promise.all([
    Post.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("author", "name")
      .populate("resort", "name")
      .lean(),
    Post.countDocuments(filter),
  ]);

  const likedIds = await likedSet(req.user._id, posts);

  res.json({
    success: true,
    count: posts.length,
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
    data: posts.map((p) => shapePost(p, { likedIds, viewer: req.user })),
  });
});

// @route   GET /api/community/posts/:id
// @access  Private
exports.getPost = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id)
    .populate("author", "name")
    .populate("resort", "name")
    .lean();

  if (!post || post.status === "removed") {
    return next(new ErrorResponse("Post not found", 404));
  }
  // A hidden post stays readable to whoever may moderate it, and to nobody else.
  if (post.status === "hidden" && !mayModerate(req.user, post)) {
    return next(new ErrorResponse("Post not found", 404));
  }

  const likedIds = await likedSet(req.user._id, [post]);
  res.json({ success: true, data: shapePost(post, { likedIds, viewer: req.user }) });
});

// ── Writing ─────────────────────────────────────────────────────────────────
// @route   POST /api/community/posts
// @access  Private
exports.createPost = asyncHandler(async (req, res, next) => {
  const body = (req.body.body || "").trim();
  const files = req.files || [];

  if (!body && files.length === 0) {
    return next(new ErrorResponse("Write something or add a photo", 400));
  }
  if (files.length > MAX_PHOTOS) {
    return next(new ErrorResponse(`A post can carry at most ${MAX_PHOTOS} photos`, 400));
  }

  let resortId = null;
  if (req.body.resort) {
    if (!mongoose.isValidObjectId(req.body.resort)) {
      return next(new ErrorResponse("Invalid resort id", 400));
    }
    const exists = await Resort.exists({ _id: req.body.resort });
    if (!exists) return next(new ErrorResponse("Resort not found", 404));
    resortId = req.body.resort;
  }

  // Photos are stored before the post so a post is never created pointing at
  // files that failed to save. If one fails, the ones already stored are
  // removed rather than left orphaned in the bucket.
  const stored = [];
  try {
    for (const file of files) {
      const fileId = await savePhoto({
        buffer: file.buffer,
        filename: `post-${req.user._id}-${Date.now()}-${stored.length}`,
        contentType: file.mimetype,
        metadata: { author: req.user._id, uploadedAt: new Date() },
      });
      stored.push({ fileId, mimeType: file.mimetype });
    }
  } catch (err) {
    await Promise.all(stored.map((p) => deletePhoto(p.fileId)));
    throw err;
  }

  const place = readPlace(req.body);

  let post;
  try {
    post = await Post.create({
      author: req.user._id,
      resort: resortId,
      body,
      photos: stored,
      ...(place ? { place } : {}),
    });
  } catch (err) {
    await Promise.all(stored.map((p) => deletePhoto(p.fileId)));
    throw err;
  }

  const populated = await Post.findById(post._id)
    .populate("author", "name")
    .populate("resort", "name")
    .lean();

  res.status(201).json({ success: true, data: shapePost(populated, { viewer: req.user }) });
});

// @route   DELETE /api/community/posts/:id
// @access  Private — author, or a moderator of that resort
exports.deletePost = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id);
  if (!post || post.status === "removed") {
    return next(new ErrorResponse("Post not found", 404));
  }

  const isAuthor = String(post.author) === String(req.user._id);
  if (!isAuthor && !mayModerate(req.user, post)) {
    return next(new ErrorResponse("Not authorized to remove this post", 403));
  }

  // The post row is kept so counters and reports still resolve, but its text
  // and photos go: a guest asking for deletion should get deletion.
  await Promise.all((post.photos || []).map((p) => deletePhoto(p.fileId)));

  post.status = "removed";
  post.body = "";
  post.photos = [];
  if (!isAuthor) {
    post.moderation = { by: req.user._id, at: new Date(), reason: req.body.reason || "Removed by moderator" };
  }
  await post.save();

  res.json({ success: true, message: "Post removed" });
});

// ── Photos ──────────────────────────────────────────────────────────────────
// @route   GET /api/community/photos/:fileId
// @access  Private
exports.getPhoto = asyncHandler(async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.fileId)) {
    return next(new ErrorResponse("Photo not found", 404));
  }

  const file = await findPhoto(req.params.fileId);
  if (!file) return next(new ErrorResponse("Photo not found", 404));

  res.set("Content-Type", file.contentType || "image/jpeg");
  res.set("Cache-Control", "private, max-age=86400");

  openPhoto(req.params.fileId)
    .on("error", () => {
      if (!res.headersSent) res.status(404).json({ success: false, error: "Photo not found" });
    })
    .pipe(res);
});

// ── Likes ───────────────────────────────────────────────────────────────────
// @route   POST /api/community/posts/:id/like
// @access  Private
exports.likePost = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id).select("status likeCount");
  if (!post || post.status !== "visible") {
    return next(new ErrorResponse("Post not found", 404));
  }

  try {
    // The unique index is the guard: a second like by the same guest lands
    // here and the counter is left alone.
    await Like.create({ post: post._id, user: req.user._id });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) {
      return res.json({ success: true, data: { likedByMe: true, likeCount: post.likeCount } });
    }
    throw err;
  }

  const updated = await Post.findByIdAndUpdate(
    post._id,
    { $inc: { likeCount: 1 } },
    { new: true, select: "likeCount" },
  );

  res.json({ success: true, data: { likedByMe: true, likeCount: updated.likeCount } });
});

// @route   DELETE /api/community/posts/:id/like
// @access  Private
exports.unlikePost = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id).select("status likeCount");
  if (!post) return next(new ErrorResponse("Post not found", 404));

  const removed = await Like.deleteOne({ post: post._id, user: req.user._id });

  // Only move the counter if a like was actually there to remove.
  if (removed.deletedCount === 0) {
    return res.json({ success: true, data: { likedByMe: false, likeCount: post.likeCount } });
  }

  const updated = await Post.findOneAndUpdate(
    { _id: post._id, likeCount: { $gt: 0 } },
    { $inc: { likeCount: -1 } },
    { new: true, select: "likeCount" },
  );

  res.json({
    success: true,
    data: { likedByMe: false, likeCount: updated ? updated.likeCount : 0 },
  });
});

// ── Comments ────────────────────────────────────────────────────────────────
// @route   GET /api/community/posts/:id/comments
// @access  Private
exports.getComments = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id).select("status resort").lean();
  if (!post || post.status === "removed") {
    return next(new ErrorResponse("Post not found", 404));
  }

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = { post: post._id, status: "visible" };

  const [comments, total] = await Promise.all([
    Comment.find(filter)
      .sort({ createdAt: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("author", "name")
      .lean(),
    Comment.countDocuments(filter),
  ]);

  res.json({
    success: true,
    count: comments.length,
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
    data: comments.map((c) => ({
      _id: c._id,
      body: c.body,
      createdAt: c.createdAt,
      author: {
        _id: c.author ? c.author._id : null,
        name: c.author ? c.author.name : "A guest",
        isYou: Boolean(c.author && String(c.author._id) === String(req.user._id)),
      },
      canDelete:
        Boolean(c.author && String(c.author._id) === String(req.user._id)) ||
        mayModerate(req.user, post),
    })),
  });
});

// @route   POST /api/community/posts/:id/comments
// @access  Private
exports.addComment = asyncHandler(async (req, res, next) => {
  const body = (req.body.body || "").trim();
  if (!body) return next(new ErrorResponse("A comment cannot be empty", 400));

  const post = await Post.findById(req.params.id).select("status");
  if (!post || post.status !== "visible") {
    return next(new ErrorResponse("Post not found", 404));
  }

  const comment = await Comment.create({
    post: post._id,
    author: req.user._id,
    body,
  });

  await Post.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });

  res.status(201).json({
    success: true,
    data: {
      _id: comment._id,
      body: comment.body,
      createdAt: comment.createdAt,
      author: { _id: req.user._id, name: req.user.name, isYou: true },
      canDelete: true,
    },
  });
});

// @route   DELETE /api/community/comments/:id
// @access  Private — author, or a moderator of that resort
exports.deleteComment = asyncHandler(async (req, res, next) => {
  const comment = await Comment.findById(req.params.id);
  if (!comment || comment.status === "removed") {
    return next(new ErrorResponse("Comment not found", 404));
  }

  const post = await Post.findById(comment.post).select("resort").lean();
  const isAuthor = String(comment.author) === String(req.user._id);
  if (!isAuthor && !(post && mayModerate(req.user, post))) {
    return next(new ErrorResponse("Not authorized to remove this comment", 403));
  }

  comment.status = "removed";
  comment.body = "";
  if (!isAuthor) {
    comment.moderation = { by: req.user._id, at: new Date(), reason: req.body.reason || null };
  }
  await comment.save();

  await Post.findOneAndUpdate(
    { _id: comment.post, commentCount: { $gt: 0 } },
    { $inc: { commentCount: -1 } },
  );

  res.json({ success: true, message: "Comment removed" });
});

// ── Reporting ───────────────────────────────────────────────────────────────
// @route   POST /api/community/posts/:id/report
// @access  Private
exports.reportPost = asyncHandler(async (req, res, next) => {
  const post = await Post.findById(req.params.id).select("status author");
  if (!post || post.status === "removed") {
    return next(new ErrorResponse("Post not found", 404));
  }
  if (String(post.author) === String(req.user._id)) {
    return next(new ErrorResponse("You cannot report your own post", 400));
  }

  try {
    await Report.create({
      targetType: "post",
      target: post._id,
      reportedBy: req.user._id,
      reason: req.body.reason || "other",
      note: req.body.note,
    });
  } catch (err) {
    // One report per guest. Saying so plainly beats letting them report twice
    // and wonder why nothing changed.
    if (err.code === DUPLICATE_KEY) {
      return res.json({ success: true, message: "You have already reported this post" });
    }
    throw err;
  }

  await Post.updateOne({ _id: post._id }, { $inc: { reportCount: 1 } });

  res.status(201).json({
    success: true,
    message: "Thank you. Our team will review this post.",
  });
});

// ── Moderation ──────────────────────────────────────────────────────────────
// @route   GET /api/community/moderation/queue
// @access  Private — resort_admin | super_admin
exports.getModerationQueue = asyncHandler(async (req, res) => {
  const filter = { reportCount: { $gt: 0 }, status: { $ne: "removed" } };

  // A resort admin only sees their own resort's posts.
  if (req.user.role === "resort_admin") {
    filter.resort = req.user.resort || null;
  }

  const posts = await Post.find(filter)
    .sort({ reportCount: -1, createdAt: -1 })
    .limit(50)
    .populate("author", "name email")
    .populate("resort", "name")
    .lean();

  const reports = await Report.find({
    targetType: "post",
    target: { $in: posts.map((p) => p._id) },
    status: "open",
  })
    .select("target reason note createdAt")
    .lean();

  const byPost = reports.reduce((acc, r) => {
    const key = String(r.target);
    (acc[key] = acc[key] || []).push({ reason: r.reason, note: r.note, createdAt: r.createdAt });
    return acc;
  }, {});

  res.json({
    success: true,
    count: posts.length,
    data: posts.map((p) => ({
      _id: p._id,
      body: p.body,
      photos: (p.photos || []).map((ph) => ({ id: ph.fileId })),
      author: { _id: p.author && p.author._id, name: p.author && p.author.name },
      resort: p.resort ? { _id: p.resort._id, name: p.resort.name } : null,
      status: p.status,
      reportCount: p.reportCount,
      createdAt: p.createdAt,
      reports: byPost[String(p._id)] || [],
    })),
  });
});

// @route   PUT /api/community/moderation/posts/:id
// @access  Private — resort_admin | super_admin
// body: { action: "hide" | "restore" | "dismiss", reason }
exports.moderatePost = asyncHandler(async (req, res, next) => {
  const { action, reason } = req.body;
  if (!["hide", "restore", "dismiss"].includes(action)) {
    return next(new ErrorResponse("action must be hide, restore or dismiss", 400));
  }

  const post = await Post.findById(req.params.id);
  if (!post || post.status === "removed") {
    return next(new ErrorResponse("Post not found", 404));
  }
  if (!mayModerate(req.user, post)) {
    return next(new ErrorResponse("Not authorized to moderate this post", 403));
  }

  if (action === "hide") {
    post.status = "hidden";
    post.moderation = { by: req.user._id, at: new Date(), reason: reason || null };
  } else if (action === "restore") {
    post.status = "visible";
    post.moderation = { by: req.user._id, at: new Date(), reason: reason || null };
  }

  // Either way the complaints are settled, so the post leaves the queue
  // instead of coming back up every time it is opened.
  post.reportCount = 0;
  await post.save();

  await Report.updateMany(
    { targetType: "post", target: post._id, status: "open" },
    {
      $set: {
        status: action === "dismiss" ? "dismissed" : "actioned",
        reviewedBy: req.user._id,
        reviewedAt: new Date(),
      },
    },
  );

  res.json({ success: true, data: { _id: post._id, status: post.status } });
});

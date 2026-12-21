const asyncHandler = require("../utils/asyncHandler");
const ErrorResponse = require("../utils/errorResponse");
const User = require("../models/User");
const Booking = require("../models/Booking");
const {
  saveDocument,
  openDocument,
  deleteDocument,
} = require("../utils/documentStore");

// What a guest and a reviewer are allowed to see. The document image is never
// part of a JSON response — it is fetched separately, per request, and logged.
const publicView = (user) => {
  const v = user.verification || {};
  return {
    status: v.status || "not_submitted",
    documentType: v.documentType || null,
    documentNumber: v.documentNumber || null,
    nationality: v.nationality || null,
    expiryDate: v.expiryDate || null,
    submittedAt: v.submittedAt || null,
    reviewedAt: v.reviewedAt || null,
    rejectionReason: v.rejectionReason || null,
    hasDocument: Boolean(v.fileId),
  };
};

// A resort admin may only open documents belonging to guests who have booked
// their resort. Super admins are unrestricted.
async function mayReview(reviewer, guestId) {
  if (reviewer.role === "super_admin") return true;
  if (reviewer.role !== "resort_admin" || !reviewer.resort) return false;

  const booking = await Booking.exists({
    guest: guestId,
    resort: reviewer.resort,
  });
  return Boolean(booking);
}

// ── @route   GET /api/verifications/me
// ── @access  Private — any signed-in user
exports.getMyVerification = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: publicView(req.user) });
});

// ── @route   POST /api/verifications
// ── @access  Private — any signed-in user
// Multipart: `document` file plus documentType / documentNumber / nationality /
// expiryDate fields.
exports.submitVerification = asyncHandler(async (req, res, next) => {
  if (!req.file) {
    return next(new ErrorResponse("A photo of the document is required", 400));
  }

  const { documentType, documentNumber, nationality, expiryDate } = req.body;

  if (!["passport", "national_id"].includes(documentType)) {
    return next(
      new ErrorResponse("Document type must be passport or national_id", 400),
    );
  }
  if (!documentNumber || !String(documentNumber).trim()) {
    return next(new ErrorResponse("Document number is required", 400));
  }

  const user = await User.findById(req.user._id);
  if (!user) return next(new ErrorResponse("User not found", 404));

  if (user.verification?.status === "approved") {
    return next(
      new ErrorResponse(
        "Your identity is already verified. Contact support to change your document.",
        400,
      ),
    );
  }

  // Replace any previous submission so we never accumulate ID images.
  await deleteDocument(user.verification?.fileId);

  const fileId = await saveDocument({
    buffer: req.file.buffer,
    filename: `${user._id}-${Date.now()}`,
    contentType: req.file.mimetype,
    metadata: { user: user._id, documentType },
  });

  user.verification = {
    status: "pending",
    documentType,
    documentNumber: String(documentNumber).trim(),
    nationality: nationality ? String(nationality).trim() : undefined,
    expiryDate: expiryDate || undefined,
    fileId,
    mimeType: req.file.mimetype,
    submittedAt: new Date(),
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: undefined,
  };

  await user.save({ validateBeforeSave: false });

  res.status(201).json({ success: true, data: publicView(user) });
});

// ── @route   GET /api/verifications/me/document
// ── @access  Private — the owner only
exports.getMyDocument = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.user._id);
  if (!user?.verification?.fileId) {
    return next(new ErrorResponse("No document on file", 404));
  }
  streamDocument(res, next, user.verification);
});

// ── @route   GET /api/verifications
// ── @access  Private — super_admin, resort_admin
// Resort admins see only guests who have booked their resort.
exports.listVerifications = asyncHandler(async (req, res) => {
  const status = req.query.status || "pending";
  const filter = { "verification.status": status };

  if (req.user.role === "resort_admin") {
    const guestIds = await Booking.distinct("guest", {
      resort: req.user.resort,
    });
    filter._id = { $in: guestIds };
  }

  const users = await User.find(filter)
    .select("name email phone verification")
    .populate("verification.reviewedBy", "name")
    .sort({ "verification.submittedAt": 1 });

  res.status(200).json({
    success: true,
    count: users.length,
    data: users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      phone: u.phone || null,
      verification: publicView(u),
      reviewedBy: u.verification?.reviewedBy?.name || null,
    })),
  });
});

// ── @route   GET /api/verifications/:userId/document
// ── @access  Private — super_admin, or the guest's resort admin
exports.getUserDocument = asyncHandler(async (req, res, next) => {
  if (!(await mayReview(req.user, req.params.userId))) {
    return next(
      new ErrorResponse("Not authorized to view this document", 403),
    );
  }

  const user = await User.findById(req.params.userId);
  if (!user?.verification?.fileId) {
    return next(new ErrorResponse("No document on file", 404));
  }

  // Who opened whose document, and when.
  console.log(
    `[verification] ${req.user.role} ${req.user._id} opened document of user ${user._id}`,
  );

  streamDocument(res, next, user.verification);
});

// ── @route   PUT /api/verifications/:userId/decision
// ── @access  Private — super_admin, or the guest's resort admin
exports.reviewVerification = asyncHandler(async (req, res, next) => {
  const { action, reason } = req.body;

  if (!["approve", "reject"].includes(action)) {
    return next(new ErrorResponse("Action must be approve or reject", 400));
  }
  if (!(await mayReview(req.user, req.params.userId))) {
    return next(new ErrorResponse("Not authorized to review this guest", 403));
  }

  const user = await User.findById(req.params.userId);
  if (!user) return next(new ErrorResponse("User not found", 404));
  if (user.verification?.status !== "pending") {
    return next(new ErrorResponse("There is no pending submission to review", 400));
  }

  if (action === "reject") {
    if (!reason || !String(reason).trim()) {
      return next(new ErrorResponse("A reason is required when rejecting", 400));
    }
    // A rejected image has served its purpose — do not keep it.
    await deleteDocument(user.verification.fileId);
    user.verification.fileId = null;
    user.verification.status = "rejected";
    user.verification.rejectionReason = String(reason).trim();
  } else {
    user.verification.status = "approved";
    user.verification.rejectionReason = undefined;
  }

  user.verification.reviewedBy = req.user._id;
  user.verification.reviewedAt = new Date();
  await user.save({ validateBeforeSave: false });

  res.status(200).json({ success: true, data: publicView(user) });
});

// ── Shared: pipe a stored document at the response ──────────────────────────
function streamDocument(res, next, verification) {
  res.set("Content-Type", verification.mimeType || "application/octet-stream");
  // Identity documents must not sit in any shared cache.
  res.set("Cache-Control", "no-store, private");

  openDocument(verification.fileId)
    .on("error", () => next(new ErrorResponse("Document could not be read", 404)))
    .pipe(res);
}

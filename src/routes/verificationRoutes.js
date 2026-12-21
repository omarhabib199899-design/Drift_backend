const express = require("express");
const multer = require("multer");
const router = express.Router();
const { protect, authorize } = require("../middlewares/auth");
const {
  getMyVerification,
  submitVerification,
  getMyDocument,
  listVerifications,
  getUserDocument,
  reviewVerification,
} = require("../controllers/verificationController");

// Kept in memory and handed straight to GridFS: on Vercel the filesystem is
// ephemeral, so writing a temp file would be both pointless and a place for an
// identity document to linger.
const ACCEPTED = ["image/jpeg", "image/png", "image/heic", "image/webp", "application/pdf"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!ACCEPTED.includes(file.mimetype)) {
      return cb(new Error("Document must be a JPEG, PNG, HEIC, WebP or PDF"));
    }
    cb(null, true);
  },
});

// Turn multer's own failures into the API's error shape.
const uploadDocument = (req, res, next) =>
  upload.single("document")(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Document must be 8MB or smaller"
        : err.message;
    res.status(400).json({ success: false, error: message });
  });

router.use(protect);

// ── Guest's own verification ────────────────────────────────────────────────
router.get("/me", getMyVerification);
router.get("/me/document", getMyDocument);
router.post("/", uploadDocument, submitVerification);

// ── Review (super admin, or the guest's own resort admin) ───────────────────
router.get("/", authorize("super_admin", "resort_admin"), listVerifications);
router.get(
  "/:userId/document",
  authorize("super_admin", "resort_admin"),
  getUserDocument,
);
router.put(
  "/:userId/decision",
  authorize("super_admin", "resort_admin"),
  reviewVerification,
);

module.exports = router;

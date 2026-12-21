const express = require("express");
const multer = require("multer");
const { protect, authorize } = require("../middlewares/auth");
const {
  getFeed,
  getPost,
  createPost,
  deletePost,
  getPhoto,
  likePost,
  unlikePost,
  getComments,
  addComment,
  deleteComment,
  reportPost,
  getModerationQueue,
  moderatePost,
} = require("../controllers/communityController");

const router = express.Router();

// Photos are held in memory and handed to GridFS: on Vercel the filesystem is
// ephemeral, so a temp file would be pointless.
const ACCEPTED = ["image/jpeg", "image/png", "image/heic", "image/webp"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 4 },
  fileFilter: (req, file, cb) => {
    if (!ACCEPTED.includes(file.mimetype)) {
      return cb(new Error("Photos must be JPEG, PNG, HEIC or WebP"));
    }
    cb(null, true);
  },
});

// Turn multer's own failures into the API's error shape.
const uploadPhotos = (req, res, next) =>
  upload.array("photos", 4)(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Each photo must be 6MB or smaller"
        : err.code === "LIMIT_FILE_COUNT"
          ? "A post can carry at most 4 photos"
          : err.message;
    res.status(400).json({ success: false, error: message });
  });

// The community is for signed-in guests only — there is no public feed.
router.use(protect);

// ── Moderation (declared first: these paths must not be read as post ids) ──
router.get("/moderation/queue", authorize("super_admin", "resort_admin"), getModerationQueue);
router.put("/moderation/posts/:id", authorize("super_admin", "resort_admin"), moderatePost);

// ── Photos ─────────────────────────────────────────────────────────────────
router.get("/photos/:fileId", getPhoto);

// ── Comments on their own path ─────────────────────────────────────────────
router.delete("/comments/:id", deleteComment);

// ── Posts ──────────────────────────────────────────────────────────────────
router.route("/posts").get(getFeed).post(uploadPhotos, createPost);
router.route("/posts/:id").get(getPost).delete(deletePost);

router.post("/posts/:id/like", likePost);
router.delete("/posts/:id/like", unlikePost);

router.route("/posts/:id/comments").get(getComments).post(addComment);
router.post("/posts/:id/report", reportPost);

module.exports = router;

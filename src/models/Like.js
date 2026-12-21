const mongoose = require("mongoose");

// One row per guest per post. The unique index is what makes liking
// idempotent: a double tap, or a retried request, cannot count twice, and no
// counter needs a transaction to stay honest.
const LikeSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

LikeSchema.index({ post: 1, user: 1 }, { unique: true });
// Marking which posts the reader has already liked, in one query per page.
LikeSchema.index({ user: 1, post: 1 });

module.exports = mongoose.model("Like", LikeSchema);

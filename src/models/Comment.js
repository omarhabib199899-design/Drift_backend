const mongoose = require("mongoose");

const CommentSchema = new mongoose.Schema(
  {
    post: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Post",
      required: true,
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    body: {
      type: String,
      required: [
        function () { return this.status !== "removed"; },
        "A comment cannot be empty",
      ],
      trim: true,
      maxlength: [1000, "A comment cannot be longer than 1000 characters"],
    },
    status: {
      type: String,
      enum: ["visible", "hidden", "removed"],
      default: "visible",
    },
    moderation: {
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      at: { type: Date, default: null },
      reason: { type: String, default: null },
    },
  },
  { timestamps: true },
);

// Reading one post's comments in order.
CommentSchema.index({ post: 1, status: 1, createdAt: 1 });

module.exports = mongoose.model("Comment", CommentSchema);

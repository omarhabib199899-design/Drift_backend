const mongoose = require("mongoose");

// A guest's post in the community feed. Counts for likes and comments are
// cached here so the feed does not need a lookup per row; they are only ever
// moved by $inc alongside the write that caused them, and can be rebuilt from
// the Like and Comment collections if they ever drift.
const PostSchema = new mongoose.Schema(
  {
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Author is required"],
      index: true,
    },

    // Where the post is about. Optional: a guest may post without tying it to
    // a resort, but when set it lets a resort admin moderate their own feed.
    resort: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Resort",
      default: null,
      index: true,
    },
    activity: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Activity",
      default: null,
    },

    body: {
      type: String,
      required: [
        function () { return this.status !== "removed"; },
        "Say something in your post",
      ],
      trim: true,
      maxlength: [2000, "A post cannot be longer than 2000 characters"],
    },

    // GridFS ids in the communityPhotos bucket, served through the API.
    photos: [
      {
        fileId: { type: mongoose.Schema.Types.ObjectId, required: true },
        mimeType: { type: String },
      },
    ],

    // Where the post was taken, when the guest chose to say. The label is
    // what to show; the pin is what a map app needs.
    place: {
      label: { type: String, trim: true, maxlength: 120, default: null },
      lat: {
        type: Number,
        default: null,
        min: [-90, "Latitude must be between -90 and 90"],
        max: [90, "Latitude must be between -90 and 90"],
      },
      lng: {
        type: Number,
        default: null,
        min: [-180, "Longitude must be between -180 and 180"],
        max: [180, "Longitude must be between -180 and 180"],
      },
    },

    likeCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },

    // visible  — in the feed
    // hidden   — taken down by a moderator, kept for the record
    // removed  — deleted by its author
    status: {
      type: String,
      enum: ["visible", "hidden", "removed"],
      default: "visible",
      index: true,
    },
    moderation: {
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      at: { type: Date, default: null },
      reason: { type: String, default: null },
    },

    // Raised by reports; a moderator clears it after looking.
    reportCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

// The feed query: visible posts, newest first, optionally one resort.
PostSchema.index({ status: 1, createdAt: -1 });
PostSchema.index({ resort: 1, status: 1, createdAt: -1 });
// The moderation queue: most-reported first.
PostSchema.index({ reportCount: -1, createdAt: -1 });

module.exports = mongoose.model("Post", PostSchema);

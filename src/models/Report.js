const mongoose = require("mongoose");

// A guest flagging a post or comment. One report per guest per target, so the
// count on the post reflects how many people complained, not how many times
// one person tapped.
const ReportSchema = new mongoose.Schema(
  {
    targetType: { type: String, enum: ["post", "comment"], required: true },
    target: { type: mongoose.Schema.Types.ObjectId, required: true },
    reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reason: {
      type: String,
      enum: ["spam", "offensive", "harassment", "misleading", "other"],
      default: "other",
    },
    note: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ["open", "actioned", "dismissed"],
      default: "open",
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

ReportSchema.index({ targetType: 1, target: 1, reportedBy: 1 }, { unique: true });
ReportSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("Report", ReportSchema);

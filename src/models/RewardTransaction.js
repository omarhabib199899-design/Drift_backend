const mongoose = require("mongoose");

// An append-only ledger. Nothing here is ever edited or deleted: a correction
// is a new entry. The balance cached on the user is derived from these rows,
// so if the two ever disagree the ledger is right.
const RewardTransactionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    type: {
      type: String,
      required: true,
      enum: [
        "signup_bonus",
        "booking_completed",
        "referral",
        "review",
        "redemption",
        "refund",
        "adjustment",
      ],
    },
    // Positive credits the guest, negative debits them.
    points: { type: Number, required: true },
    // Balance immediately after this entry — makes a statement readable
    // without replaying the whole ledger.
    balanceAfter: { type: Number, required: true },

    title: { type: String, required: true },
    subtitle: { type: String, default: "" },

    // What caused this entry. `key` is what makes an award idempotent: the
    // same event can never be paid twice.
    source: {
      kind: {
        type: String,
        enum: ["booking", "user", "offer", "manual", null],
        default: null,
      },
      id: { type: mongoose.Schema.Types.ObjectId, default: null },
      key: { type: String, default: null },
    },
  },
  { timestamps: true },
);

// One award per event. Sparse so entries without a key (manual adjustments)
// are unaffected.
RewardTransactionSchema.index(
  { "source.key": 1 },
  { unique: true, sparse: true },
);

// Statements are read newest-first, per user.
RewardTransactionSchema.index({ user: 1, createdAt: -1 });

// Ledger rows are immutable — block the usual ways of changing one.
const blockUpdate = function (next) {
  next(new Error("Reward ledger entries are immutable"));
};
RewardTransactionSchema.pre("updateOne", blockUpdate);
RewardTransactionSchema.pre("findOneAndUpdate", blockUpdate);
RewardTransactionSchema.pre("updateMany", blockUpdate);

module.exports = mongoose.model("RewardTransaction", RewardTransactionSchema);

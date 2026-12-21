const express = require("express");
const { protect } = require("../middlewares/auth");
const {
  getWallet,
  getTransactions,
  getOffers,
  redeem,
  getCoupons,
  getReferral,
  claimReferral,
} = require("../controllers/rewardsController");

const router = express.Router();

// Every route here reads or spends the signed-in guest's own points.
router.use(protect);

router.get("/wallet", getWallet);
router.get("/transactions", getTransactions);
router.get("/offers", getOffers);
router.post("/redeem", redeem);
router.get("/coupons", getCoupons);
router.get("/referral", getReferral);
router.post("/referral/claim", claimReferral);

module.exports = router;

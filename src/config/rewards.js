// ── Drift Rewards — the rules, in one place ─────────────────────────────────
// Every value a guest can earn or spend lives here, never in a route handler
// and never on the client. The app displays these; it never decides them.

// What an event is worth. Keyed by the ledger entry's `type`.
const EARN_RULES = Object.freeze({
  signup_bonus:      { points: 100, title: "Welcome reward",   subtitle: "Thanks for joining Drift" },
  booking_completed: { points: 100, title: "Booking completed", subtitle: "Earned after your activity" },
  referral:          { points: 50,  title: "Referral reward",   subtitle: "A friend completed their first booking" },
  review:            { points: 25,  title: "Review approved",   subtitle: "Thanks for the feedback" },
});

// What a guest can spend points on. `id` is what the client sends to redeem.
const OFFERS = Object.freeze([
  {
    id: "discount_10",
    title: "10% Activity Discount",
    description: "Save on your next eligible Drift experience.",
    cost: 1000,
    discountPercent: 10,
    tag: "POPULAR",
    validDays: 90,
  },
  {
    id: "discount_15",
    title: "15% Activity Discount",
    description: "A bigger saving for your next adventure.",
    cost: 1800,
    discountPercent: 15,
    tag: "BEST VALUE",
    validDays: 90,
  },
  {
    id: "discount_20",
    title: "20% Activity Discount",
    description: "Unlock a special discount on selected activities.",
    cost: 3000,
    discountPercent: 20,
    tag: "PREMIUM",
    validDays: 90,
  },
]);

// Membership tiers, by lifetime points earned — spending never demotes anyone.
const TIERS = Object.freeze([
  { key: "bronze",   label: "Bronze",   from: 0,     perk: "Earn points on every completed booking" },
  { key: "silver",   label: "Silver",   from: 2000,  perk: "Early access to new experiences" },
  { key: "gold",     label: "Gold",     from: 6000,  perk: "Priority support and seasonal bonuses" },
  { key: "platinum", label: "Platinum", from: 15000, perk: "Complimentary upgrades where available" },
]);

function tierFor(lifetimeEarned = 0) {
  let current = TIERS[0];
  for (const tier of TIERS) {
    if (lifetimeEarned >= tier.from) current = tier;
  }
  const next = TIERS.find((t) => t.from > lifetimeEarned) || null;
  return {
    ...current,
    next: next
      ? { key: next.key, label: next.label, from: next.from, pointsAway: next.from - lifetimeEarned }
      : null,
  };
}

function offerById(id) {
  return OFFERS.find((o) => o.id === id) || null;
}

module.exports = { EARN_RULES, OFFERS, TIERS, tierFor, offerById };

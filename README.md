# Resort Booking API

A Node.js/Express REST API for resort activity bookings with Stripe payments.

---

## Stack

- **Runtime**: Node.js + Express
- **Database**: MongoDB + Mongoose
- **Auth**: JWT (Bearer token)
- **Payments**: Stripe (PaymentIntents + Webhooks)
- **Email**: Nodemailer (SMTP)

---

## Setup

```bash
npm install
cp .env.example .env   # fill in your values
npm run seed           # creates super admin + sample data
npm run dev            # starts on PORT=5000
```

---

## Environment Variables

| Variable | Description |
|---|---|
| `PORT` | Server port (default 5000) |
| `MONGO_URI` | MongoDB connection string |
| `JWT_SECRET` | Long random string for JWT signing |
| `JWT_EXPIRE` | Token expiry e.g. `7d` |
| `STRIPE_PUBLISHABLE_KEY` | Stripe publishable key |
| `STRIPE_SECRET_KEY` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | From Stripe dashboard → Webhooks |
| `CLIENT_URL` | Frontend URL (used in reset-password link) |
| `SMTP_HOST` | SMTP host (e.g. smtp.mailtrap.io) |
| `SMTP_PORT` | SMTP port (default 587) |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password |
| `FROM_EMAIL` | Sender email address |
| `FROM_NAME` | Sender display name |
| `CANCEL_FREE_HOURS` | Free cancellation window in hours (default 24) |

---

## Roles

| Role | Description |
|---|---|
| `guest` | Self-registered users, can browse and book activities |
| `resort_admin` | Manages a single resort's activities and bookings |
| `super_admin` | Full platform access |

---

## API Reference

### Auth  `/api/auth`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| POST | `/register` | Public | Register as guest |
| POST | `/login` | Public | Login (all roles) |
| GET | `/me` | Private | Get current user |
| PUT | `/updateprofile` | Private | Update name/phone |
| PUT | `/updatepassword` | Private | Change password |
| POST | `/forgotpassword` | Public | Send password reset email |
| PUT | `/resetpassword/:token` | Public | Reset password via token |

---

### Resorts  `/api/resorts`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/` | Public | List all active resorts |
| GET | `/:id` | Public | Get single resort |
| POST | `/` | super_admin | Create resort |
| PUT | `/:id` | super_admin, resort_admin | Update resort |
| DELETE | `/:id` | super_admin | Soft-delete resort |
| POST | `/:id/assign-admin` | super_admin | Assign resort admin |

---

### Activities  `/api/resorts/:resortId/activities`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/` | Public | List activities (filter by category, price, search) |
| GET | `/:id` | Public | Get single activity |
| POST | `/` | resort_admin, super_admin | Create activity |
| PUT | `/:id` | resort_admin, super_admin | Update activity |
| DELETE | `/:id` | resort_admin, super_admin | Soft-delete activity |

---

### Bookings  `/api/bookings`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/availability` | Public | Check available spots for a slot |
| POST | `/` | guest | Create booking + Stripe PaymentIntent |
| GET | `/my` | guest | View own bookings |
| GET | `/resort/:resortId` | resort_admin, super_admin | All bookings for a resort |
| GET | `/:id` | owner, resort_admin, super_admin | Single booking |
| PUT | `/:id/cancel` | owner, resort_admin, super_admin | Cancel booking (refund if eligible) |
| PUT | `/:id/complete` | resort_admin, super_admin | Mark booking as completed |
| PUT | `/:id/reschedule` | resort_admin, super_admin | Reschedule to new date/time |
| POST | `/webhook` | Stripe (signature verified) | Handle Stripe payment events |

#### Availability check
```
GET /api/bookings/availability?activityId=xxx&activityDate=2025-06-01&activityTime=10:00
```

#### Cancellation policy
- Guests: free cancellation if ≥ `CANCEL_FREE_HOURS` (default 24h) before activity
- Resort admins / super admin: can always cancel with full refund
- Refund issued automatically via Stripe if payment was made

---

### Admin  `/api/admin`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/dashboard` | super_admin | Platform stats |
| GET | `/users` | super_admin | List users |
| POST | `/users/create-resort-admin` | super_admin | Create resort admin account |
| PUT | `/users/:id/toggle` | super_admin | Activate/deactivate user |

---

## Booking Status Flow

```
pending → confirmed (via Stripe webhook on payment success)
        → cancelled (payment failed / manual cancel)

confirmed → completed (resort marks activity as done)
          → cancelled (with refund if within policy window)
```

## Email Notifications

The following emails are sent automatically:

| Trigger | Recipient | Template |
|---|---|---|
| Payment confirmed (webhook) | Guest | Booking confirmation with details |
| Booking cancelled | Guest | Cancellation notice + refund status |
| Booking rescheduled | Guest | New date/time with old date shown |
| Forgot password | User | Reset link (expires in 10 minutes) |


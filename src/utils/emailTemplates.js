/**
 * emailTemplates.js
 * Returns HTML strings for each notification type.
 * Keep styles inline so email clients render them correctly.
 */

const base = (title, bodyHtml) => `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center" style="padding:40px 0;">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08);">
        <!-- Header -->
        <tr><td style="background:#1a6b5a;padding:32px 40px;">
          <h1 style="margin:0;color:#fff;font-size:22px;">🏖️ Resort Booking</h1>
        </td></tr>
        <!-- Title -->
        <tr><td style="padding:32px 40px 0;">
          <h2 style="margin:0 0 16px;color:#1a1a1a;font-size:20px;">${title}</h2>
        </td></tr>
        <!-- Body -->
        <tr><td style="padding:0 40px 32px;color:#444;font-size:15px;line-height:1.6;">
          ${bodyHtml}
        </td></tr>
        <!-- Footer -->
        <tr><td style="background:#f9f9f9;padding:20px 40px;border-top:1px solid #eee;">
          <p style="margin:0;color:#888;font-size:12px;">© ${new Date().getFullYear()} Resort Booking System. This is an automated message.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

// ── OTP Verification ──────────────────────────────────────────────────────────
exports.otpTemplate = ({ name, otp }) =>
  base(
    '🔐 Verify Your Email',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>Thanks for signing up! Use the code below to verify your email address.</p>
     <div style="margin:32px 0;text-align:center;">
       <span style="display:inline-block;background:#f0faf7;border:2px dashed #1a6b5a;border-radius:10px;
                    padding:16px 40px;font-size:36px;font-weight:bold;letter-spacing:10px;color:#1a6b5a;">
         ${otp}
       </span>
     </div>
     <p>This code expires in <strong>10 minutes</strong>.</p>
     <p>If you didn't create an account, you can safely ignore this email.</p>`
  );


exports.forgotPasswordTemplate = ({ name, resetUrl }) =>
  base(
    'Reset Your Password',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>We received a request to reset the password for your account.</p>
     <p style="margin:24px 0;">
       <a href="${resetUrl}"
          style="background:#1a6b5a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block;">
         Reset Password
       </a>
     </p>
     <p>This link expires in <strong>10 minutes</strong>.</p>
     <p>If you didn't request this, you can safely ignore this email.</p>`
  );

// ── Resort Admin Invitation ───────────────────────────────────────────────────
exports.invitationTemplate = ({ name, resortName, inviteUrl }) =>
  base(
    '🏨 You\'ve Been Invited',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>You've been invited to manage <strong>${resortName}</strong> on Resort Booking.</p>
     <p style="margin:24px 0;">
       <a href="${inviteUrl}"
          style="background:#1a6b5a;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block;">
         Set Up Your Account
       </a>
     </p>
     <p>This link expires in <strong>3 days</strong>.</p>
     <p>If you weren't expecting this invitation, you can safely ignore this email.</p>`
  );

// ── Booking Confirmed ─────────────────────────────────────────────────────────
exports.bookingConfirmedTemplate = ({ name, booking }) =>
  base(
    '✅ Booking Confirmed!',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>Your payment was successful and your booking is confirmed.</p>
     <table width="100%" cellpadding="8" cellspacing="0"
            style="background:#f9f9f9;border-radius:6px;margin:16px 0;font-size:14px;">
       <tr><td style="color:#666;">Activity</td>    <td><strong>${booking.activityName}</strong></td></tr>
       <tr><td style="color:#666;">Resort</td>      <td>${booking.resortName}</td></tr>
       <tr><td style="color:#666;">Date</td>        <td>${booking.activityDate}</td></tr>
       <tr><td style="color:#666;">Time</td>        <td>${booking.activityTime}</td></tr>
       <tr><td style="color:#666;">Participants</td><td>${booking.participants}</td></tr>
       <tr><td style="color:#666;">Room</td>        <td>${booking.roomNumber}</td></tr>
       <tr><td style="color:#666;">Total Paid</td>  <td><strong>${booking.currency.toUpperCase()} ${booking.totalAmount.toFixed(2)}</strong></td></tr>
       <tr><td style="color:#666;">Booking ID</td>  <td style="font-family:monospace;font-size:12px;">${booking.id}</td></tr>
     </table>
     <p>See you at the resort! 🌴</p>`
  );

// ── Booking Cancelled ─────────────────────────────────────────────────────────
exports.bookingCancelledTemplate = ({ name, booking, reason }) =>
  base(
    '❌ Booking Cancelled',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>Your booking has been cancelled.</p>
     <table width="100%" cellpadding="8" cellspacing="0"
            style="background:#f9f9f9;border-radius:6px;margin:16px 0;font-size:14px;">
       <tr><td style="color:#666;">Activity</td>   <td><strong>${booking.activityName}</strong></td></tr>
       <tr><td style="color:#666;">Resort</td>     <td>${booking.resortName}</td></tr>
       <tr><td style="color:#666;">Date</td>       <td>${booking.activityDate}</td></tr>
       <tr><td style="color:#666;">Booking ID</td> <td style="font-family:monospace;font-size:12px;">${booking.id}</td></tr>
       ${reason ? `<tr><td style="color:#666;">Reason</td><td>${reason}</td></tr>` : ''}
       ${booking.paymentStatus === 'refunded'
         ? `<tr><td style="color:#666;">Refund</td><td style="color:#1a6b5a;"><strong>A full refund has been issued to your original payment method.</strong></td></tr>`
         : ''}
     </table>
     <p>If you have questions, please contact the resort directly.</p>`
  );

// ── Booking Rescheduled ───────────────────────────────────────────────────────
exports.bookingRescheduledTemplate = ({ name, booking, oldDate, oldTime }) =>
  base(
    '🗓️ Booking Rescheduled',
    `<p>Hi <strong>${name}</strong>,</p>
     <p>Your booking has been rescheduled by the resort.</p>
     <table width="100%" cellpadding="8" cellspacing="0"
            style="background:#f9f9f9;border-radius:6px;margin:16px 0;font-size:14px;">
       <tr><td style="color:#666;">Activity</td>    <td><strong>${booking.activityName}</strong></td></tr>
       <tr><td style="color:#666;">Resort</td>      <td>${booking.resortName}</td></tr>
       <tr><td style="color:#666;">Previous Date</td><td><s style="color:#999;">${oldDate} at ${oldTime}</s></td></tr>
       <tr><td style="color:#666;">New Date</td>    <td><strong style="color:#1a6b5a;">${booking.activityDate} at ${booking.activityTime}</strong></td></tr>
       <tr><td style="color:#666;">Room</td>        <td>${booking.roomNumber}</td></tr>
       <tr><td style="color:#666;">Booking ID</td>  <td style="font-family:monospace;font-size:12px;">${booking.id}</td></tr>
     </table>
     <p>If this new time doesn't work for you, you can cancel your booking.</p>`
  );

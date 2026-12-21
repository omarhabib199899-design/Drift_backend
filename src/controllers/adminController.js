const crypto = require('crypto');
const asyncHandler = require('../utils/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const User = require('../models/User');
const Resort = require('../models/Resort');
const Booking = require('../models/Booking');
const sendEmail = require('../utils/sendEmail');
const { invitationTemplate } = require('../utils/emailTemplates');
const { baseUrl } = require('../utils/appLink');

// ── @route   GET /api/admin/users
// ── @access  Private — super_admin
exports.getUsers = asyncHandler(async (req, res) => {
  const { role, search } = req.query;
  const filter = {};
  if (role) filter.role = role;
  if (search) filter.name = new RegExp(search, 'i');

  const users = await User.find(filter).populate('resort', 'name').sort({ createdAt: -1 });
  res.status(200).json({ success: true, count: users.length, data: users });
});

// ── Helper: send (or re-send) the invite email for a resort admin ──────────
const sendInviteEmail = async (req, user, resortName) => {
  const inviteToken = user.getInviteToken();
  await user.save({ validateBeforeSave: false });

  const inviteUrl = `${baseUrl(req)}/api/auth/invite-redirect/${inviteToken}`;

  await sendEmail({
    to: user.email,
    subject: '🏨 You\'ve Been Invited — Resort Booking',
    html: invitationTemplate({ name: user.name, resortName, inviteUrl }),
  });
};

// ── @route   POST /api/admin/users/create-resort-admin
// ── @access  Private — super_admin
exports.createResortAdmin = asyncHandler(async (req, res, next) => {
  const { name, email, phone, resortId } = req.body;

  const existing = await User.findOne({ email });
  if (existing) return next(new ErrorResponse('Email already registered', 400));

  let resort = null;
  if (resortId) {
    resort = await Resort.findById(resortId);
    if (!resort) return next(new ErrorResponse('Resort not found', 404));
  }

  const user = await User.create({
    name,
    email,
    password: crypto.randomBytes(32).toString('hex'), // unusable placeholder — replaced when invite is accepted
    phone,
    role: 'resort_admin',
    resort: resortId || null,
    isActive: false,
  });

  // Link admin to resort
  if (resortId) {
    await Resort.findByIdAndUpdate(resortId, { admin: user._id });
  }

  try {
    await sendInviteEmail(req, user, resort ? resort.name : 'Resort Booking');
  } catch (err) {
    await user.deleteOne();
    if (resortId) await Resort.findByIdAndUpdate(resortId, { admin: null });
    return next(new ErrorResponse('Could not send invitation email. Please try again.', 500));
  }

  const responseUser = user.toObject();
  delete responseUser.password;
  delete responseUser.inviteToken;
  delete responseUser.inviteExpire;

  res.status(201).json({ success: true, message: 'Invitation sent', data: responseUser });
});

// ── @route   POST /api/admin/users/:id/resend-invite
// ── @access  Private — super_admin
exports.resendInvite = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id).populate('resort', 'name');
  if (!user) return next(new ErrorResponse('User not found', 404));
  if (user.isActive || !user.inviteToken) {
    return next(new ErrorResponse('This user has already accepted their invitation', 400));
  }

  try {
    await sendInviteEmail(req, user, user.resort ? user.resort.name : 'Resort Booking');
  } catch (err) {
    return next(new ErrorResponse('Could not send invitation email. Please try again.', 500));
  }

  res.status(200).json({ success: true, message: 'Invitation resent' });
});

// ── @route   PUT /api/admin/users/:id/toggle
// ── @access  Private — super_admin
exports.toggleUserActive = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.params.id);
  if (!user) return next(new ErrorResponse('User not found', 404));
  if (user.role === 'super_admin') return next(new ErrorResponse('Cannot deactivate super admin', 400));

  user.isActive = !user.isActive;
  await user.save();

  res.status(200).json({
    success: true,
    message: `User ${user.isActive ? 'activated' : 'deactivated'}`,
    data: user,
  });
});

// ── @route   GET /api/admin/dashboard
// ── @access  Private — super_admin
exports.getDashboardStats = asyncHandler(async (req, res) => {
  const [
    totalResorts,
    totalUsers,
    totalAdmins,
    totalBookings,
    paidBookings,
  ] = await Promise.all([
    Resort.countDocuments({ isActive: true }),
    User.countDocuments({ role: 'guest' }),
    User.countDocuments({ role: 'resort_admin' }),
    Booking.countDocuments(),
    Booking.find({ paymentStatus: 'paid' }).select('totalAmount'),
  ]);

  const totalRevenue = paidBookings.reduce((sum, b) => sum + b.totalAmount, 0);

  res.status(200).json({
    success: true,
    data: {
      totalResorts,
      totalUsers,
      totalAdmins,
      totalBookings,
      totalRevenue,
    },
  });
});

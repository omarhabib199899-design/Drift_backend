const asyncHandler = require('../utils/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const Resort = require('../models/Resort');
const User = require('../models/User');

// ── @route   GET /api/resorts
// ── @access  Public
exports.getResorts = asyncHandler(async (req, res) => {
  const { city, country, search } = req.query;

  const filter = { isActive: true };

  if (city) filter['location.city'] = new RegExp(city, 'i');
  if (country) filter['location.country'] = new RegExp(country, 'i');
  if (search) filter.name = new RegExp(search, 'i');

  const resorts = await Resort.find(filter)
    .populate('admin', 'name email')
    .populate('activitiesCount')
    .sort({ createdAt: -1 });

  res.status(200).json({ success: true, count: resorts.length, data: resorts });
});

// ── @route   GET /api/resorts/:id
// ── @access  Public
exports.getResort = asyncHandler(async (req, res, next) => {
  const resort = await Resort.findById(req.params.id)
    .populate('admin', 'name email')
    .populate('activitiesCount');

  if (!resort) return next(new ErrorResponse('Resort not found', 404));

  res.status(200).json({ success: true, data: resort });
});

// ── @route   POST /api/resorts
// ── @access  Private — super_admin only
exports.createResort = asyncHandler(async (req, res, next) => {
  const resort = await Resort.create(req.body);

  res.status(201).json({ success: true, data: resort });
});

// ── @route   PUT /api/resorts/:id
// ── @access  Private — super_admin or resort's own admin
exports.updateResort = asyncHandler(async (req, res, next) => {
  let resort = await Resort.findById(req.params.id);
  if (!resort) return next(new ErrorResponse('Resort not found', 404));

  // Resort admin can only update their own resort
  if (
    req.user.role === 'resort_admin' &&
    resort.admin?.toString() !== req.user.id
  ) {
    return next(new ErrorResponse('Not authorized to update this resort', 403));
  }

  // Resort admins cannot change admin assignment
  if (req.user.role === 'resort_admin') {
    delete req.body.admin;
  }

  resort = await Resort.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  });

  res.status(200).json({ success: true, data: resort });
});

// ── @route   DELETE /api/resorts/:id
// ── @access  Private — super_admin only
exports.deleteResort = asyncHandler(async (req, res, next) => {
  const resort = await Resort.findById(req.params.id);
  if (!resort) return next(new ErrorResponse('Resort not found', 404));

  // Soft delete
  resort.isActive = false;
  await resort.save();

  res.status(200).json({ success: true, message: 'Resort deactivated' });
});

// ── @route   POST /api/resorts/:id/assign-admin
// ── @access  Private — super_admin only
exports.assignAdmin = asyncHandler(async (req, res, next) => {
  const { adminId } = req.body;

  const resort = await Resort.findById(req.params.id);
  if (!resort) return next(new ErrorResponse('Resort not found', 404));

  const admin = await User.findById(adminId);
  if (!admin) return next(new ErrorResponse('User not found', 404));

  if (admin.role !== 'resort_admin') {
    return next(new ErrorResponse('User must have resort_admin role', 400));
  }

  // Unlink any previous resort assignment for this admin
  await User.updateMany({ resort: resort._id }, { resort: null });

  admin.resort = resort._id;
  await admin.save();

  resort.admin = admin._id;
  await resort.save();

  res.status(200).json({
    success: true,
    message: `${admin.name} assigned as admin for ${resort.name}`,
  });
});

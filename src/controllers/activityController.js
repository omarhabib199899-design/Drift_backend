const asyncHandler = require('../utils/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const Activity = require('../models/Activity');
const Resort = require('../models/Resort');

// ── @route   GET /api/resorts/:resortId/activities
// ── @access  Public
exports.getActivities = asyncHandler(async (req, res) => {
  const { category, minPrice, maxPrice, search } = req.query;

  const filter = { resort: req.params.resortId, isActive: true };

  if (category) filter.category = category;
  if (search) filter.name = new RegExp(search, 'i');
  if (minPrice || maxPrice) {
    filter.price = {};
    if (minPrice) filter.price.$gte = Number(minPrice);
    if (maxPrice) filter.price.$lte = Number(maxPrice);
  }

  const activities = await Activity.find(filter)
    .populate('resort', 'name currency')
    .sort({ createdAt: -1 });

  res.status(200).json({ success: true, count: activities.length, data: activities });
});

// ── @route   GET /api/resorts/:resortId/activities/:id
// ── @access  Public
exports.getActivity = asyncHandler(async (req, res, next) => {
  const activity = await Activity.findOne({
    _id: req.params.id,
    resort: req.params.resortId,
  }).populate('resort', 'name currency');

  if (!activity) return next(new ErrorResponse('Activity not found', 404));

  res.status(200).json({ success: true, data: activity });
});

// ── @route   POST /api/resorts/:resortId/activities
// ── @access  Private — resort_admin (own resort) or super_admin
exports.createActivity = asyncHandler(async (req, res, next) => {
  const resort = await Resort.findById(req.params.resortId);
  if (!resort) return next(new ErrorResponse('Resort not found', 404));

  // Resort admin ownership check
  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== req.params.resortId
  ) {
    return next(new ErrorResponse('You can only add activities to your resort', 403));
  }

  req.body.resort = req.params.resortId;

  const activity = await Activity.create(req.body);

  res.status(201).json({ success: true, data: activity });
});

// ── @route   PUT /api/resorts/:resortId/activities/:id
// ── @access  Private — resort_admin (own resort) or super_admin
exports.updateActivity = asyncHandler(async (req, res, next) => {
  let activity = await Activity.findOne({
    _id: req.params.id,
    resort: req.params.resortId,
  });

  if (!activity) return next(new ErrorResponse('Activity not found', 404));

  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== req.params.resortId
  ) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  activity = await Activity.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  });

  res.status(200).json({ success: true, data: activity });
});

// ── @route   DELETE /api/resorts/:resortId/activities/:id
// ── @access  Private — resort_admin (own resort) or super_admin
exports.deleteActivity = asyncHandler(async (req, res, next) => {
  const activity = await Activity.findOne({
    _id: req.params.id,
    resort: req.params.resortId,
  });

  if (!activity) return next(new ErrorResponse('Activity not found', 404));

  if (
    req.user.role === 'resort_admin' &&
    req.user.resort?.toString() !== req.params.resortId
  ) {
    return next(new ErrorResponse('Not authorized', 403));
  }

  // Soft delete
  activity.isActive = false;
  await activity.save();

  res.status(200).json({ success: true, message: 'Activity deactivated' });
});

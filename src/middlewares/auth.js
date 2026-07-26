const jwt = require('jsonwebtoken');
const asyncHandler = require('../utils/asyncHandler');
const ErrorResponse = require('../utils/errorResponse');
const User = require('../models/User');

// ── Protect: require valid JWT ──────────────────────────────────────────────
exports.protect = asyncHandler(async (req, res, next) => {
  let token;

  if (req.headers.authorization?.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return next(new ErrorResponse('Not authorized to access this route', 401));
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).select('-password');

    if (!req.user || !req.user.isActive) {
      return next(new ErrorResponse('User not found or deactivated', 401));
    }

    next();
  } catch (err) {
    return next(new ErrorResponse('Token is invalid or expired', 401));
  }
});

// ── Authorize: restrict to specific roles ──────────────────────────────────
// Usage: authorize('super_admin', 'resort_admin')
exports.authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(
        new ErrorResponse(
          `Role '${req.user.role}' is not authorized to access this route`,
          403
        )
      );
    }
    next();
  };
};

// ── Resort Admin guard: can only touch their own resort ────────────────────
exports.ownResortOnly = asyncHandler(async (req, res, next) => {
  if (req.user.role === 'super_admin') return next(); // super admin bypasses

  const resortId = req.params.resortId || req.body.resort;

  if (!resortId) {
    return next(new ErrorResponse('Resort ID is required', 400));
  }

  if (req.user.resort?.toString() !== resortId.toString()) {
    return next(
      new ErrorResponse('You can only manage your own resort', 403)
    );
  }

  next();
});

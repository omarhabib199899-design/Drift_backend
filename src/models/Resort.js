const mongoose = require('mongoose');

const ResortSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Resort name is required'],
      trim: true,
      maxlength: [150, 'Resort name cannot exceed 150 characters'],
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
    },
    location: {
      address: { type: String, required: true },
      city: { type: String, required: true },
      country: { type: String, required: true },

      // Set when someone drops a pin. Null until then.
      lat: {
        type: Number,
        default: null,
        min: [-90, "Latitude must be between -90 and 90"],
        max: [90, "Latitude must be between -90 and 90"],
      },
      lng: {
        type: Number,
        default: null,
        min: [-180, "Longitude must be between -180 and 180"],
        max: [180, "Longitude must be between -180 and 180"],
      },
    },
    images: [
      {
        url: String,
        alt: String,
      },
    ],
    coverImage: {
      type: String,
      default: '',
    },
    rating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    amenities: [String],
    isActive: {
      type: Boolean,
      default: true,
    },
    // Admin of this resort
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Virtual: activities count
ResortSchema.virtual('activitiesCount', {
  ref: 'Activity',
  localField: '_id',
  foreignField: 'resort',
  count: true,
});

module.exports = mongoose.model('Resort', ResortSchema);

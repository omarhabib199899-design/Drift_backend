const mongoose = require('mongoose');

const ActivitySchema = new mongoose.Schema(
  {
    resort: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Resort',
      required: [true, 'Resort is required'],
    },
    name: {
      type: String,
      required: [true, 'Activity name is required'],
      trim: true,
      maxlength: [150, 'Name cannot exceed 150 characters'],
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
    },
    category: {
      type: String,
      enum: [
        'water_sports',
        'land_sports',
        'wellness',
        'dining',
        'entertainment',
        'tours',
        'fitness',
        'kids',
        'other',
      ],
      default: 'other',
    },
    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: [0, 'Price cannot be negative'],
    },
    duration: {
      // duration in minutes
      type: Number,
      required: [true, 'Duration is required'],
      min: [1, 'Duration must be at least 1 minute'],
    },
    maxParticipants: {
      type: Number,
      default: 1,
      min: 1,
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
    schedule: [
      {
        // e.g. available times per day
        day: {
          type: String,
          enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
        },
        startTime: String, // "09:00"
        endTime: String,   // "11:00"
      },
    ],
    isActive: {
      type: Boolean,
      default: true,
    },
    requirements: {
      // e.g. "Minimum age 12, Swimming ability required"
      type: String,
      default: '',
    },
    includes: [String], // ["Equipment", "Instructor", "Refreshments"]
    location: {
      // Where in the resort, in words: "North jetty", "Spa, level 2"
      type: String,
      default: '',
    },

    // An optional pin for the meeting point, when the written location is not
    // enough to find it.
    coordinates: {
      lat: {
        type: Number,
        default: null,
        min: [-90, 'Latitude must be between -90 and 90'],
        max: [90, 'Latitude must be between -90 and 90'],
      },
      lng: {
        type: Number,
        default: null,
        min: [-180, 'Longitude must be between -180 and 180'],
        max: [180, 'Longitude must be between -180 and 180'],
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Index for faster lookup by resort
ActivitySchema.index({ resort: 1, isActive: 1 });

module.exports = mongoose.model('Activity', ActivitySchema);

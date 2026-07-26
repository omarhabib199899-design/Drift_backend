require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const Resort = require('../models/Resort');
const Activity = require('../models/Activity');

const seed = async () => {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('✅ Connected to MongoDB');

  // Clear existing data (be careful in production!)
  await User.deleteMany({});
  await Resort.deleteMany({});
  await Activity.deleteMany({});
  console.log('🗑️  Cleared existing data');

  // ── Create Super Admin ──────────────────────────────────────────────────
  const superAdmin = await User.create({
    name: 'Super Admin',
    email: process.env.SUPER_ADMIN_EMAIL || 'superadmin@resorts.com',
    password: process.env.SUPER_ADMIN_PASSWORD || 'SuperAdmin@123',
    role: 'super_admin',
  });
  console.log('👑 Super Admin created:', superAdmin.email);

  // ── Create Resort Admin ─────────────────────────────────────────────────
  const resortAdmin = await User.create({
    name: 'Beach Resort Admin',
    email: 'admin@beachresort.com',
    password: 'Admin@123',
    role: 'resort_admin',
  });

  // ── Create Sample Resort ────────────────────────────────────────────────
  const resort = await Resort.create({
    name: 'Azure Beach Resort',
    description:
      'A luxury beachfront resort offering world-class amenities and stunning ocean views.',
    location: {
      address: '123 Ocean Drive',
      city: 'Sharm El-Sheikh',
      country: 'Egypt',
    },
    coverImage: 'https://images.unsplash.com/photo-1571003123894-1f0594d2b5d9?w=800',
    amenities: ['Pool', 'Spa', 'Beach Access', 'Restaurant', 'Gym', 'Water Sports'],
    currency: 'USD',
    rating: 4.8,
    admin: resortAdmin._id,
  });

  // Link admin to resort
  resortAdmin.resort = resort._id;
  await resortAdmin.save();

  console.log('🏨 Resort created:', resort.name);
  console.log('👤 Resort Admin created:', resortAdmin.email);

  // ── Create Sample Activities ────────────────────────────────────────────
  const activities = await Activity.insertMany([
    {
      resort: resort._id,
      name: 'Scuba Diving',
      description: 'Explore the underwater world with our certified instructors.',
      category: 'water_sports',
      price: 80,
      duration: 120,
      maxParticipants: 8,
      location: 'Dive Center, Beach Level',
      includes: ['Equipment', 'Instructor', 'Underwater Photos'],
      requirements: 'Minimum age 12. Basic swimming required.',
      schedule: [
        { day: 'monday', startTime: '09:00', endTime: '11:00' },
        { day: 'wednesday', startTime: '09:00', endTime: '11:00' },
        { day: 'friday', startTime: '09:00', endTime: '11:00' },
      ],
    },
    {
      resort: resort._id,
      name: 'Sunset Yoga',
      description: 'Relax and rejuvenate with a beachfront yoga session at sunset.',
      category: 'wellness',
      price: 35,
      duration: 60,
      maxParticipants: 15,
      location: 'Beach Terrace',
      includes: ['Yoga Mat', 'Water Bottle', 'Towel'],
      schedule: [
        { day: 'tuesday', startTime: '17:30', endTime: '18:30' },
        { day: 'thursday', startTime: '17:30', endTime: '18:30' },
        { day: 'saturday', startTime: '17:30', endTime: '18:30' },
      ],
    },
    {
      resort: resort._id,
      name: 'Deep Sea Fishing',
      description: 'A full-day fishing adventure in the open sea.',
      category: 'water_sports',
      price: 150,
      duration: 480,
      maxParticipants: 6,
      location: 'Marina Dock',
      includes: ['Fishing Gear', 'Captain & Crew', 'Lunch', 'Drinks'],
      schedule: [
        { day: 'saturday', startTime: '06:00', endTime: '14:00' },
        { day: 'sunday', startTime: '06:00', endTime: '14:00' },
      ],
    },
    {
      resort: resort._id,
      name: 'Spa & Massage',
      description: 'Indulge in a luxurious 90-minute full-body massage.',
      category: 'wellness',
      price: 120,
      duration: 90,
      maxParticipants: 1,
      location: 'Spa Center, Level 2',
      includes: ['Welcome Drink', 'Aromatherapy', 'Post-Massage Tea'],
    },
    {
      resort: resort._id,
      name: 'Desert Safari',
      description: 'Experience the Sinai desert at sunset with Bedouin culture.',
      category: 'tours',
      price: 60,
      duration: 240,
      maxParticipants: 20,
      location: 'Resort Lobby (pickup)',
      includes: ['Transport', 'Guide', 'Bedouin Dinner', 'Camel Ride'],
      schedule: [
        { day: 'monday', startTime: '15:00', endTime: '19:00' },
        { day: 'thursday', startTime: '15:00', endTime: '19:00' },
      ],
    },
  ]);

  console.log(`🎯 ${activities.length} activities created`);

  // ── Create Sample Guest ─────────────────────────────────────────────────
  await User.create({
    name: 'John Guest',
    email: 'guest@example.com',
    password: 'Guest@123',
    role: 'guest',
    phone: '+1234567890',
  });
  console.log('🙋 Sample guest created: guest@example.com / Guest@123');

  console.log('\n✅ Database seeded successfully!\n');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🔑 Login credentials:');
  console.log(`  Super Admin : ${process.env.SUPER_ADMIN_EMAIL} / ${process.env.SUPER_ADMIN_PASSWORD}`);
  console.log('  Resort Admin: admin@beachresort.com / Admin@123');
  console.log('  Guest       : guest@example.com / Guest@123');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  await mongoose.disconnect();
  process.exit(0);
};

seed().catch((err) => {
  console.error('Seeder error:', err);
  process.exit(1);
});

const mongoose = require('mongoose');

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error(`❌ MongoDB Error: ${error.message}`);
    // On Vercel there's no process supervisor to restart us — exiting would
    // just kill the function invocation without a way to recover.
    if (!process.env.VERCEL) process.exit(1);
    throw error;
  }
};

module.exports = connectDB;

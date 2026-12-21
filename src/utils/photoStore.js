const mongoose = require("mongoose");
const { Readable } = require("stream");

// Community photos live in their own GridFS bucket, kept apart from identity
// documents so that a change to how one is served can never widen access to
// the other. These are shown to any signed-in guest; ID documents are not.
const BUCKET_NAME = "communityPhotos";

function bucket() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database connection is not ready");
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

const toObjectId = (id) =>
  id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(String(id));

exports.savePhoto = ({ buffer, filename, contentType, metadata }) =>
  new Promise((resolve, reject) => {
    const uploadStream = bucket().openUploadStream(filename, { contentType, metadata });
    Readable.from(buffer)
      .pipe(uploadStream)
      .on("error", reject)
      .on("finish", () => resolve(uploadStream.id));
  });

exports.openPhoto = (fileId) => bucket().openDownloadStream(toObjectId(fileId));

exports.findPhoto = async (fileId) => {
  const files = await bucket().find({ _id: toObjectId(fileId) }).limit(1).toArray();
  return files[0] || null;
};

// Missing files are not an error: the caller's intent is already satisfied.
exports.deletePhoto = async (fileId) => {
  if (!fileId) return;
  try {
    await bucket().delete(toObjectId(fileId));
  } catch (err) {
    if (!/File not found/i.test(err.message || "")) throw err;
  }
};

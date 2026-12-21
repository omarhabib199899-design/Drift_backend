const mongoose = require("mongoose");
const { Readable } = require("stream");

// Identity documents are kept in GridFS inside our own database rather than a
// third-party bucket. They are never exposed at a public URL: the only way out
// is an authenticated streaming endpoint, so access stays under our control and
// there is no CDN copy to forget about when a document is deleted.
const BUCKET_NAME = "idDocuments";

function bucket() {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection is not ready");
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

function toObjectId(id) {
  return id instanceof mongoose.Types.ObjectId
    ? id
    : new mongoose.Types.ObjectId(String(id));
}

// Store a buffer and resolve with the new file's id.
exports.saveDocument = ({ buffer, filename, contentType, metadata }) =>
  new Promise((resolve, reject) => {
    const uploadStream = bucket().openUploadStream(filename, {
      contentType,
      metadata,
    });

    Readable.from(buffer)
      .pipe(uploadStream)
      .on("error", reject)
      .on("finish", () => resolve(uploadStream.id));
  });

// A readable stream of the stored file, to pipe straight at the response.
exports.openDocument = (fileId) => bucket().openDownloadStream(toObjectId(fileId));

// Remove a stored file. Missing files are not an error — the caller's intent
// (this document should no longer exist) is already satisfied.
exports.deleteDocument = async (fileId) => {
  if (!fileId) return;
  try {
    await bucket().delete(toObjectId(fileId));
  } catch (err) {
    if (!/File not found/i.test(err.message || "")) throw err;
  }
};

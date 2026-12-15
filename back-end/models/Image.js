const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// mongoose model for an uploaded profile or group picture
// image is saved in MongoDB so it shows on every device, not just the server that got the upload
const ImageSchema = new Schema({
  data: {
    type: Buffer,
    required: true,
  },
  contentType: {
    // only png and jpeg images can be uploaded
    type: String,
    enum: ["image/png", "image/jpeg"],
    required: true,
  },
  uploadedBy: {
    // logged-in user who uploaded the image
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
});

// URL the image is served from -> GET /api/uploads/:imageId
ImageSchema.methods.toUrl = function () {
  return `/api/uploads/${this._id.toString()}`;
};

// check that a picture URL points to an image uploaded to /api/uploads
ImageSchema.statics.isUploadedImage = async function (url) {
  const imageId =
    typeof url === "string"
      ? url.match(/^\/api\/uploads\/([a-f\d]{24})$/)?.[1]
      : null;

  if (!imageId || !(await this.exists({ _id: imageId }))) {
    throw new Error("Image was not uploaded.");
  }
};

const Image = mongoose.model("Image", ImageSchema);

module.exports = Image;

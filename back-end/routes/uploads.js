// routes for uploading and viewing images -> /api/uploads
const express = require("express");
const multer = require("multer");
const mongoose = require("mongoose");
const Image = require("../models/Image.js");
const requireAuth = require("../middleware/requireAuth.js");

const router = express.Router();

// largest image that can be uploaded -> 5 MB
const maxFileSize = 5 * 1024 * 1024;

// first bytes every png or jpeg file begin with
const imageSignatures = {
  "image/png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": Buffer.from([0xff, 0xd8, 0xff]),
};

// errors shared by more than one check
const notImage = "Please choose a PNG or JPEG image.";
const imageNotFound = "This image could not be found.";

// keep image in memory so it is only saved to MongoDB once it passes every check
// skip any file that isn't an allowed image type
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxFileSize },
  fileFilter: (req, file, callback) => {
    callback(null, file.mimetype in imageSignatures);
  },
});

// upload image -> POST /api/uploads with an "image" file in form data
router.post("/", requireAuth, (req, res) => {
  upload.single("image")(req, res, async (error) => {
    // multer errors, such as a file that's too big
    if (error) {
      const message =
        error.code === "LIMIT_FILE_SIZE"
          ? "Images must be 5 MB or smaller."
          : "This image could not be uploaded.";

      return res.status(400).json({ error: message });
    }

    // no file was sent or it wasn't an image
    if (!req.file) {
      return res.status(400).json({ error: notImage });
    }

    // file's contents must be png or jpeg before reaching MongoDB
    const signature = imageSignatures[req.file.mimetype];
    if (!req.file.buffer.subarray(0, signature.length).equals(signature)) {
      return res.status(400).json({ error: notImage });
    }

    try {
      // save image in MongoDB so every device can load it
      const image = await Image.create({
        data: req.file.buffer,
        contentType: req.file.mimetype,
        uploadedBy: req.user._id,
      });

      res.status(201).json({ url: image.toUrl() });
    } catch (err) {
      console.error("Unable to upload image:", err.name, err.message);

      return res
        .status(500)
        .json({ error: "Unable to upload image. Please try again." });
    }
  });
});

// view image -> GET /api/uploads/:imageId
router.get("/:imageId", async (req, res) => {
  // not a MongoDB id -> no image could have it
  if (!mongoose.isObjectIdOrHexString(req.params.imageId)) {
    return res.status(404).json({ error: imageNotFound });
  }

  try {
    const image = await Image.findById(req.params.imageId);

    if (!image) {
      return res.status(404).json({ error: imageNotFound });
    }

    // send image bytes with the type they were uploaded as
    // an image is never changed after upload (a new picture gets a new id),
    // so browsers can keep it for a year instead of asking MongoDB for it on every page
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.set("X-Content-Type-Options", "nosniff");
    res.type(image.contentType).send(image.data);
  } catch (err) {
    console.error("Unable to load image:", err.name, err.message);

    return res
      .status(500)
      .json({ error: "Unable to load image. Please try again." });
  }
});

module.exports = router;

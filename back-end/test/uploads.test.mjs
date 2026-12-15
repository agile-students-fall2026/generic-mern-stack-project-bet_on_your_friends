// tests for image upload route and viewing uploaded images
import "dotenv/config";
import { use, expect } from "chai";
import { default as chaiHttp, request } from "chai-http";
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import app from "../app.js";
import User from "../models/User.js";
import Image from "../models/Image.js";

use(chaiHttp);

// a small file that starts as a real png image
const pngSignature = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const pngImage = Buffer.concat([pngSignature, Buffer.from("image data")]);

// MongoDB id of an image from its URL -> /api/uploads/:imageId
function imageIdFrom(url) {
  return url.split("/").pop();
}

describe("Image upload routes", function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;

  // one server per upload test
  let requester;

  // URL of image uploaded during test
  let uploadedUrl;

  // logged-in user's account + token, since only logged-in users can upload
  let user;
  let token;

  // connect to separate test database and log in a test account
  before(async () => {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is not set");
    }

    // temporary JWT secret for testing
    process.env.JWT_SECRET = randomUUID();
    process.env.JWT_EXP_DAYS = "60";

    // same MongoDB Atlas cluster but a separate database
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: "bet_on_your_friends_test",
    });

    user = await User.create({
      name: "Jane Doe",
      email: `jane-${randomUUID()}@example.com`,
      dateOfBirth: "1992-10-28",
      password: "Password123",
    });
    token = user.generateJWT();

    requester = request.execute(app).keepOpen();
  });

  // delete any test image from MongoDB
  afterEach(async () => {
    if (uploadedUrl && mongoose.connection.readyState === 1) {
      await Image.deleteOne({ _id: imageIdFrom(uploadedUrl) });
    }

    uploadedUrl = null;
  });

  // close server, remove the account and its images, and disconnect from database
  after(async () => {
    await new Promise((resolve) => requester.close(resolve));

    if (mongoose.connection.readyState === 1) {
      await Image.deleteMany({ uploadedBy: user._id });
      await User.deleteOne({ _id: user._id });
    }

    await mongoose.disconnect();

    // restore original JWT secret
    if (originalJWTSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJWTSecret;
    }

    // restore original JWT expiration
    if (originalJWTExpDays === undefined) {
      delete process.env.JWT_EXP_DAYS;
    } else {
      process.env.JWT_EXP_DAYS = originalJWTExpDays;
    }
  });

  describe("POST /api/uploads", () => {
    it("saves an image in MongoDB and serves it from its URL", async () => {
      // arrange -> a real png image

      // act -> upload image as a logged-in user, then request it from URL that came back
      const res = await requester
        .post("/api/uploads")
        .set("Authorization", `Bearer ${token}`)
        .attach("image", pngImage, {
          filename: "photo.png",
          contentType: "image/png",
        });
      uploadedUrl = res.body.url;
      const served = await requester.get(uploadedUrl).buffer(true);

      // assert -> image was saved in MongoDB with who uploaded it, and same bytes come back from its URL
      expect(res).to.have.status(201);
      expect(uploadedUrl).to.match(/^\/api\/uploads\/[a-f\d]{24}$/);

      const image = await Image.findById(imageIdFrom(uploadedUrl));
      expect(image.contentType).to.equal("image/png");
      expect(image.uploadedBy.equals(user._id)).to.equal(true);
      expect(image.data.equals(pngImage)).to.equal(true);

      expect(served).to.have.status(200);
      expect(served).to.have.header("content-type", "image/png");
      expect(served).to.have.header(
        "cache-control",
        "public, max-age=31536000, immutable",
      );
      expect(served.body.equals(pngImage)).to.equal(true);
    });

    it("returns a 401 error and saves nothing when there is no token", async () => {
      // arrange -> a real png image and images this user already saved
      const imagesBefore = await Image.countDocuments({ uploadedBy: user._id });

      // act -> try to upload without logging in
      const res = await requester
        .post("/api/uploads")
        .attach("image", pngImage, {
          filename: "photo.png",
          contentType: "image/png",
        });
      uploadedUrl = res.body.url;

      // assert -> asked to log in and no new image was saved
      expect(res).to.have.status(401);
      expect(res.body.error).to.equal("Please log in to continue.");
      expect(uploadedUrl).to.equal(undefined);
      expect(await Image.countDocuments({ uploadedBy: user._id })).to.equal(
        imagesBefore,
      );
    });

    // one test per rejected file types
    const rejectedFiles = [
      {
        problem: "the file is not an image",
        file: Buffer.from("not an image"),
        options: { filename: "notes.txt", contentType: "text/plain" },
        error: "Please choose a PNG or JPEG image.",
      },
      {
        problem: "the file is labeled as a png but is not",
        file: Buffer.from("not an image"),
        options: { filename: "photo.png", contentType: "image/png" },
        error: "Please choose a PNG or JPEG image.",
      },
      {
        problem: "the image is larger than 5 MB",
        file: Buffer.alloc(5 * 1024 * 1024 + 1),
        options: { filename: "huge.png", contentType: "image/png" },
        error: "Images must be 5 MB or smaller.",
      },
      {
        problem: "the file is a gif image",
        file: Buffer.from("GIF89a"),
        options: { filename: "photo.gif", contentType: "image/gif" },
        error: "Please choose a PNG or JPEG image.",
      },
      {
        problem: "the file is an svg image",
        file: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        options: { filename: "photo.svg", contentType: "image/svg+xml" },
        error: "Please choose a PNG or JPEG image.",
      },
    ];

    for (const { problem, file, options, error } of rejectedFiles) {
      it(`returns a 400 error and saves nothing when ${problem}`, async () => {
        // arrange -> a file that breaks one upload rule and images this user already saved
        const imagesBefore = await Image.countDocuments({
          uploadedBy: user._id,
        });

        // act -> try to upload file as a logged-in user
        const res = await requester
          .post("/api/uploads")
          .set("Authorization", `Bearer ${token}`)
          .attach("image", file, options);
        uploadedUrl = res.body.url;

        // assert -> error names the rule, no image URL comes back, and nothing reached MongoDB
        expect(res).to.have.status(400);
        expect(res.body.error).to.equal(error);
        expect(uploadedUrl).to.equal(undefined);
        expect(await Image.countDocuments({ uploadedBy: user._id })).to.equal(
          imagesBefore,
        );
      });
    }
  });

  describe("GET /api/uploads/:imageId", () => {
    // one test per image id that no image has
    const missingImages = [
      {
        problem: "no image has the id",
        imageId: new mongoose.Types.ObjectId().toString(),
      },
      { problem: "the id is not a MongoDB id", imageId: "photo.png" },
    ];

    for (const { problem, imageId } of missingImages) {
      it(`returns a 404 error when ${problem}`, async () => {
        // arrange -> an image id with no saved image

        // act -> try to view image
        const res = await requester.get(`/api/uploads/${imageId}`);

        // assert -> image not found
        expect(res).to.have.status(404);
        expect(res.body.error).to.equal("This image could not be found.");
      });
    }
  });
});

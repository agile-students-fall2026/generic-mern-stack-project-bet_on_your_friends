// tests for the account, profile settings, change password, and my bets routes
import "dotenv/config";
import { use, expect } from "chai";
import { default as chaiHttp, request } from "chai-http";
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import app from "../app.js";
import User from "../models/User.js";
import Group from "../models/Group.js";
import Prediction from "../models/Prediction.js";
import Image from "../models/Image.js";

use(chaiHttp);

// starting password for every test account
const password = "Password@123";

// send a request as a logged-in user with their JWT
function requestAs(user, method, path) {
  return request
    .execute(app)
    [method](path)
    .set("Authorization", `Bearer ${user.generateJWT()}`);
}

// save an account in the test database
// unique email so it never conflicts with other tests
function createUser(name) {
  return User.create({
    name,
    email: `${name.split(" ")[0].toLowerCase()}-${randomUUID()}@example.com`,
    dateOfBirth: "1992-10-28",
    password,
  });
}

// account from the test database with its password hash
function findWithPassword(user) {
  return User.findById(user._id).select("+password");
}

// save a test image in MongoDB so picture URLs point to a real upload
async function createImage(user) {
  const image = await Image.create({
    data: Buffer.from("test image"),
    contentType: "image/png",
    uploadedBy: user._id,
  });

  return image.toUrl();
}

describe("User account routes", function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;

  // accounts saved in test database for every test
  let maya, jordan;

  // URL of Maya's uploaded profile picture
  let mayaPhotoUrl;

  // connect to separate test database and save the accounts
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

    // saved once for every test -> each password is only hashed once
    maya = await createUser("Maya Chen");
    jordan = await createUser("Jordan Lee");

    mayaPhotoUrl = await createImage(maya);
  });

  // undo Maya's profile, password, and balance changes in one update -> ensures one test doesn't affect another test
  afterEach(async () => {
    if (maya && mongoose.connection.readyState === 1) {
      await User.updateOne(
        { _id: maya._id },
        {
          $set: { password: maya.password, coinBalance: maya.coinBalance },
          $unset: { displayName: "", photoUrl: "" },
        },
      );
    }
  });

  // remove accounts and their images + disconnect from database after all tests are completed
  after(async () => {
    if (mongoose.connection.readyState === 1) {
      const userIds = [maya, jordan].filter(Boolean).map((user) => user._id);

      await Image.deleteMany({ uploadedBy: { $in: userIds } });
      await User.deleteMany({ _id: { $in: userIds } });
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

  describe("GET /api/users/:userId", () => {
    it("returns the latest coin balance after a payout", async () => {
      // arrange -> Maya has 975 coins after placing a 25-coin bet
      await User.updateOne({ _id: maya._id }, { coinBalance: 975 });
      const before = await requestAs(maya, "get", `/api/users/${maya.id}`);

      // act -> she is paid 25 coins, then her account is loaded again
      await User.updateOne({ _id: maya._id }, { $inc: { coinBalance: 25 } });
      const after = await requestAs(maya, "get", `/api/users/${maya.id}`);

      // assert -> balance comes from MongoDB without logging in again
      expect(before).to.have.status(200);
      expect(before.body.coinBalance).to.equal(975);
      expect(after).to.have.status(200);
      expect(after.body).to.include({ id: maya.id, coinBalance: 1000 });
      expect(after.body).to.not.have.property("password");
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token

      // act -> try to load Maya's account
      const res = await request.execute(app).get(`/api/users/${maya.id}`);

      // assert -> rejected because the user isn't logged in
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
    });

    it("returns a 403 error when loading another user's account", async () => {
      // arrange -> Jordan is logged in

      // act -> Jordan tries to load Maya's account
      const res = await requestAs(jordan, "get", `/api/users/${maya.id}`);

      // assert -> only your own account can be viewed
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You can only view your own account.");
      expect(res.body).to.not.have.property("coinBalance");
    });
  });

  describe("PATCH /api/users/:userId/password", () => {
    // send a change password request as Maya for her own account
    function changePassword(body) {
      return requestAs(maya, "patch", `/api/users/${maya.id}/password`).send(
        body,
      );
    }

    it("saves the new password as a hash in MongoDB", async () => {
      // arrange -> a valid new password typed twice
      const body = {
        currentPassword: password,
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      };

      // act -> change password
      const res = await changePassword(body);

      // assert -> new password replaced old one and is never saved as plain text
      expect(res).to.have.status(200);
      expect(res.body.message).to.equal("Password updated.");

      const user = await findWithPassword(maya);

      expect(user.password).to.not.equal("NewPassword@456");
      expect(user.validPassword("NewPassword@456")).to.equal(true);
      expect(user.validPassword(password)).to.equal(false);
    });

    it("lets the user log in with the new password", async () => {
      // arrange -> Maya changes her password
      await changePassword({
        currentPassword: password,
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      });

      // act -> log in with the old and new passwords
      const oldLogin = await request
        .execute(app)
        .post("/api/auth/login")
        .send({ email: maya.email, password });
      const newLogin = await request
        .execute(app)
        .post("/api/auth/login")
        .send({ email: maya.email, password: "NewPassword@456" });

      // assert -> only the new password works
      expect(oldLogin).to.have.status(401);
      expect(newLogin).to.have.status(200);
      expect(newLogin.body.id).to.equal(maya.id);
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> valid passwords but no token
      const body = {
        currentPassword: password,
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      };

      // act -> try to change Maya's password
      const res = await request
        .execute(app)
        .patch(`/api/users/${maya.id}/password`)
        .send(body);

      // assert -> rejected and password wasn't changed
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
      expect((await findWithPassword(maya)).validPassword(password)).to.equal(
        true,
      );
    });

    it("returns a 403 error when changing another user's password", async () => {
      // arrange -> Jordan is logged in and knows Maya's current password
      const body = {
        currentPassword: password,
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      };

      // act -> Jordan tries to change Maya's password
      const res = await requestAs(
        jordan,
        "patch",
        `/api/users/${maya.id}/password`,
      ).send(body);

      // assert -> only your own password can be changed
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You can only change your own account.");
      expect((await findWithPassword(maya)).validPassword(password)).to.equal(
        true,
      );
    });

    it("returns a 400 error when a password field is empty", async () => {
      // arrange -> new password field left blank
      const body = {
        currentPassword: password,
        newPassword: "",
        confirmPassword: "",
      };

      // act -> try to change the password
      const res = await changePassword(body);

      // assert -> asked to fill in the password field
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("Please fill in every password field.");
    });

    it("returns a 400 error when a password field is not text", async () => {
      // arrange -> current password sent as an object
      const body = {
        currentPassword: { $gt: "" },
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      };

      // act -> try to change the password
      const res = await changePassword(body);

      // assert -> rejected before anything reaches MongoDB
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("Please fill in every password field.");
    });

    it("returns a 401 error when the current password is wrong", async () => {
      // arrange -> wrong current password with a valid new one
      const body = {
        currentPassword: "WrongPassword@123",
        newPassword: "NewPassword@456",
        confirmPassword: "NewPassword@456",
      };

      // act -> try to change the password
      const res = await changePassword(body);

      // assert -> rejected because the current password is incorrect
      expect(res).to.have.status(401);
      expect(res.body.error).to.equal("Your current password is incorrect.");

      // not a token problem -> front-end keeps user logged in so they can fix field
      expect(res.body).to.not.have.property("tokenRejected");
      expect((await findWithPassword(maya)).validPassword(password)).to.equal(
        true,
      );
    });

    // setup for tests for each password rule
    const brokenRules = [
      {
        rule: "is shorter than 8 characters",
        newPassword: "Pass12",
        error: "New password must be 8-64 characters.",
      },
      {
        rule: "is longer than 64 characters",
        newPassword: "Password@1".repeat(8),
        error: "New password must be 8-64 characters.",
      },
      {
        // emojis count as 2 characters, same as Create Account and the front-end
        rule: "is longer than 64 characters because of emojis",
        newPassword: `${"A".repeat(58)}a1${"😀".repeat(3)}`,
        error: "New password must be 8-64 characters.",
      },
      {
        rule: "has no uppercase letter",
        newPassword: "newpassword456",
        error: "New password must include an uppercase letter.",
      },
      {
        rule: "has no lowercase letter",
        newPassword: "NEWPASSWORD456",
        error: "New password must include a lowercase letter.",
      },
      {
        rule: "has no number",
        newPassword: "NewPassword",
        error: "New password must include a number.",
      },
      {
        // 64 characters but more than 72 bytes, so bcrypt would cut it off
        rule: "is longer than bcrypt can hash",
        newPassword: `Aa1${"é".repeat(61)}`,
        error: "New password is too long.",
      },
    ];

    for (const { rule, newPassword, error } of brokenRules) {
      it(`returns a 400 error when the new password ${rule}`, async () => {
        // arrange -> a new password that breaks any one rule
        const body = {
          currentPassword: password,
          newPassword,
          confirmPassword: newPassword,
        };

        // act -> try to change the password
        const res = await changePassword(body);

        // assert -> error is the rule that was broken
        expect(res).to.have.status(400);
        expect(res.body.error).to.equal(error);
      });
    }

    it("returns a 400 error when the new passwords do not match", async () => {
      // arrange -> a valid new password but a different confirmation password
      const body = {
        currentPassword: password,
        newPassword: "NewPassword@456",
        confirmPassword: "Different@789",
      };

      // act -> try to change the password
      const res = await changePassword(body);

      // assert -> asked to make both new passwords match
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("New passwords do not match.");
    });

    it("returns a 400 error when the new password is the same as the current one", async () => {
      // arrange -> current password reused as the new one
      const body = {
        currentPassword: password,
        newPassword: password,
        confirmPassword: password,
      };

      // act -> try to change the password
      const res = await changePassword(body);

      // assert -> asked to pick a different password
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal(
        "New password must be different from your current password.",
      );
    });
  });

  describe("PATCH /api/users/:userId", () => {
    // send a profile settings request as Maya for her own account
    function updateProfile(body) {
      return requestAs(maya, "patch", `/api/users/${maya.id}`).send(body);
    }

    it("saves a new display name and profile picture in MongoDB", async () => {
      // arrange -> a new display name and an uploaded image's URL
      const body = { displayName: "  Maya C  ", photoUrl: mayaPhotoUrl };

      // act -> update Maya's profile
      const res = await updateProfile(body);

      // assert -> trimmed name and picture were saved and password isn't sent back
      expect(res).to.have.status(200);
      expect(res.body).to.include({
        id: maya.id,
        displayName: "Maya C",
        photoUrl: mayaPhotoUrl,
      });
      expect(res.body).to.not.have.property("password");

      const user = await User.findById(maya._id);

      expect(user).to.include({
        displayName: "Maya C",
        photoUrl: mayaPhotoUrl,
      });
    });

    it("only changes the fields that were sent", async () => {
      // arrange -> Maya already has a display name
      await updateProfile({ displayName: "Maya C" });

      // act -> update only her profile picture
      const res = await updateProfile({ photoUrl: mayaPhotoUrl });

      // assert -> display name was kept and password still works
      expect(res).to.have.status(200);

      const user = await findWithPassword(maya);

      expect(user).to.include({
        displayName: "Maya C",
        photoUrl: mayaPhotoUrl,
      });
      expect(user.validPassword(password)).to.equal(true);
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> a valid display name but no token

      // act -> try to update Maya's profile
      const res = await request
        .execute(app)
        .patch(`/api/users/${maya.id}`)
        .send({ displayName: "Maya C" });

      // assert -> rejected and nothing was saved
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
      expect((await User.findById(maya._id)).displayName).to.equal(undefined);
    });

    it("returns a 403 error when changing another user's profile", async () => {
      // arrange -> Jordan is logged in

      // act -> Jordan tries to change Maya's display name
      const res = await requestAs(
        jordan,
        "patch",
        `/api/users/${maya.id}`,
      ).send({ displayName: "Not Maya" });

      // assert -> only your own profile can be changed
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You can only change your own account.");
      expect((await User.findById(maya._id)).displayName).to.equal(undefined);
    });

    it("returns a 400 error when the profile picture was not uploaded", async () => {
      // arrange -> a picture URL with no matching image in MongoDB
      const body = {
        photoUrl: `/api/uploads/${new mongoose.Types.ObjectId()}`,
      };

      // act -> try to update Maya's profile
      const res = await updateProfile(body);

      // assert -> image error and no profile picture
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("Please choose an image file.");
      expect((await User.findById(maya._id)).photoUrl).to.equal(undefined);
    });

    // tests per display name rule
    const invalidNames = [
      {
        problem: "shorter than 3 characters",
        displayName: " M a ",
        error: "Display name must be at least 3 characters.",
      },
      {
        problem: "longer than 30 characters",
        displayName: "a".repeat(31),
        error: "Display name must be 30 characters or less.",
      },
      {
        // emojis count as 2 characters, same as the front-end
        problem: "longer than 30 characters because of emojis",
        displayName: "😀".repeat(16),
        error: "Display name must be 30 characters or less.",
      },
      {
        problem: "not text",
        displayName: { $set: "Maya" },
        error: "Display name must be at least 3 characters.",
      },
    ];

    for (const { problem, displayName, error } of invalidNames) {
      it(`returns a 400 error when the display name is ${problem}`, async () => {
        // arrange -> display name that breaks one rule

        // act -> try to update Maya's profile
        const res = await updateProfile({ displayName });

        // assert -> error names the rule and no display name
        expect(res).to.have.status(400);
        expect(res.body.error).to.equal(error);
        expect((await User.findById(maya._id)).displayName).to.equal(undefined);
      });
    }
  });
  describe("GET /api/users/:userId/bets", () => {
    let rivals, study;

    const predictionFields = {
      question: "Will the team finish on Friday?",
      outcomes: ["Yes", "No"],
      deadline: new Date("2026-11-22T12:00:00.000Z"),
      stake: 25,
    };

    beforeEach(async () => {
      // Save two groups for the bet history tests.
      const groupFields = {
        whoCanInvite: "all",
        adminIds: [jordan._id],
        memberIds: [maya._id, jordan._id],
        memberLimit: 5,
        photoSeed: "my-bets-test",
      };

      const groups = await Group.create([
        {
          ...groupFields,
          name: "Roommate Rivals",
          inviteCode: randomUUID().slice(0, 6).toUpperCase(),
        },
        {
          ...groupFields,
          name: "Study Squad",
          inviteCode: randomUUID().slice(0, 6).toUpperCase(),
        },
      ]);
      rivals = groups[0];
      study = groups[1];
    });

    afterEach(async () => {
      // Remove the groups and predictions created for these tests.
      if (jordan && mongoose.connection.readyState === 1) {
        await Prediction.deleteMany({ creatorId: jordan.id });
        await Group.deleteMany({ adminIds: jordan._id });
      }
    });

    it("returns bets for the signed-in user, newest first", async () => {
      // arrange -> Maya bet in two groups and Jordan also bet on the first prediction
      const [first, second] = await Prediction.create([
        {
          ...predictionFields,
          creatorId: jordan.id,
          groupId: rivals.id,
          bets: [
            {
              userId: maya.id,
              outcome: "Yes",
              amount: 25,
              placedAt: "2026-11-20T12:00:00.000Z",
            },
            {
              userId: jordan.id,
              outcome: "No",
              amount: 25,
              placedAt: "2026-11-21T13:00:00.000Z",
            },
          ],
        },
        {
          ...predictionFields,
          creatorId: jordan.id,
          groupId: study.id,
          bets: [
            {
              userId: maya.id,
              outcome: "No",
              amount: 25,
              placedAt: "2026-11-21T12:00:00.000Z",
            },
          ],
        },
      ]);

      // act -> load Maya's bet history
      const res = await requestAs(maya, "get", `/api/users/${maya.id}/bets`);

      // assert -> Maya's bets come back newest first, with their group details
      expect(res).to.have.status(200);
      expect(res.body.map((row) => row.prediction.id)).to.deep.equal([
        second.id,
        first.id,
      ]);
      expect(res.body.map((row) => row.bet.userId)).to.deep.equal([
        maya.id,
        maya.id,
      ]);
      expect(res.body[0].group.name).to.equal("Study Squad");
      expect(res.body[0].canOpen).to.equal(true);
    });

    it("keeps a resolved bet visible after the user leaves the group", async () => {
      // arrange -> Maya wins a bet and leaves the group
      await Prediction.create({
        ...predictionFields,
        creatorId: jordan.id,
        groupId: rivals.id,
        result: "Yes",
        bets: [{ userId: maya.id, outcome: "Yes", amount: 25, payout: 50 }],
      });
      await Group.updateOne(
        { _id: rivals._id },
        { $pull: { memberIds: maya._id } },
      );

      // act -> load Maya's bet history after leaving
      const res = await requestAs(maya, "get", `/api/users/${maya.id}/bets`);

      // assert -> the result and payout still show and the prediction link is hidden
      expect(res).to.have.status(200);
      expect(res.body).to.have.lengthOf(1);
      expect(res.body[0].prediction.result).to.equal("Yes");
      expect(res.body[0].bet.payout).to.equal(50);
      expect(res.body[0].canOpen).to.equal(false);
    });

    it("returns an empty list when the user has no bets", async () => {
      // arrange -> Maya has no saved bets

      // act -> load Maya's bet history
      const res = await requestAs(maya, "get", `/api/users/${maya.id}/bets`);

      // assert -> the request succeeds and returns an empty list
      expect(res).to.have.status(200);
      expect(res.body).to.deep.equal([]);
    });

    it("returns a 403 when requesting another user's bets", async () => {
      // arrange -> Maya is signed in and Jordan has a separate account

      // act -> request Jordan's bet history using Maya's token
      const res = await requestAs(maya, "get", `/api/users/${jordan.id}/bets`);

      // assert -> Maya is only allowed to view her own bets
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You can only view your own bets.");
    });
  });
});
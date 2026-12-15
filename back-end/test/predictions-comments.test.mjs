import "dotenv/config";
import { use, expect } from "chai";
import { default as chaiHttp, request } from "chai-http";
import app from "../app.js";
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import User from "../models/User.js";
import Group from "../models/Group.js";
import Prediction from "../models/Prediction.js";

use(chaiHttp);

function requestAs(user, method, path) {
  return request
    .execute(app)
    [method](path)
    .set("Authorization", `Bearer ${user.generateJWT()}`);
}

function createUser(name) {
  return User.create({
    name,
    email: `${name}-${randomUUID()}@example.com`,
    dateOfBirth: "1992-10-28",
    password: "Password123",
  });
}

describe("POST /api/predictions/:predictionId/comments", function () {
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;
  let u1, u2, u3, group, p1;

  before(async () => {
    // Save the accounts and group in the separate Atlas test database.
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is not set");
    }

    process.env.JWT_SECRET = randomUUID();
    process.env.JWT_EXP_DAYS = "60";
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: "bet_on_your_friends_test",
    });

    u1 = await createUser("u1");
    u2 = await createUser("u2");
    u3 = await createUser("u3");
    group = await Group.create({
      name: "Comment Test Group",
      whoCanInvite: "all",
      inviteCode: randomUUID().slice(0, 6).toUpperCase(),
      adminIds: [u2._id],
      memberIds: [u1._id, u2._id],
      memberLimit: 5,
      photoSeed: "comments-test",
    });
  });

  beforeEach(async () => {
    // Start each test with a prediction and no comments.
    p1 = await Prediction.create({
      groupId: group.id,
      creatorId: u2.id,
      question: "Will the team finish on Friday?",
      outcomes: ["Yes", "No"],
      deadline: new Date(Date.now() + 86400000),
      stake: 25,
    });
  });

  afterEach(async () => {
    // Remove the prediction and its comments after each test.
    if (p1 && mongoose.connection.readyState === 1) {
      await Prediction.deleteOne({ _id: p1._id });
    }
  });

  after(async () => {
    // Remove the test accounts and group, then restore the JWT settings.
    try {
      if (mongoose.connection.readyState === 1) {
        if (group) await Group.deleteOne({ _id: group._id });
        await User.deleteMany({
          _id: { $in: [u1, u2, u3].filter(Boolean).map((user) => user._id) },
        });
      }
    } finally {
      if (originalJWTSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJWTSecret;
      }

      if (originalJWTExpDays === undefined) {
        delete process.env.JWT_EXP_DAYS;
      } else {
        process.env.JWT_EXP_DAYS = originalJWTExpDays;
      }

      await mongoose.disconnect();
    }
  });

  it("saves a comment from a group member in MongoDB", async () => {
    // arrange -> u1 belongs to the group that owns p1
    const body = { text: "  I think so!  " };

    // act -> u1 posts a comment and we load the saved prediction again
    const res = await requestAs(
      u1,
      "post",
      `/api/predictions/${p1.id}/comments`,
    ).send(body);
    const saved = await Prediction.findOne({ id: p1.id });

    // assert -> the saved comment has trimmed text and the signed-in author
    expect(res).to.have.status(201);
    expect(res.body).to.include({ userId: u1.id, text: "I think so!" });
    expect(res.body.id).to.be.a("string");
    expect(res.body.createdAt).to.be.a("string");
    expect(saved.toPublicPrediction().comments).to.deep.equal([res.body]);
  });

  it("rejects a comment containing only spaces", async () => {
    // arrange -> spaces alone should not count as a comment
    const body = { text: "   " };

    // act -> try to post the comment
    const res = await requestAs(
      u1,
      "post",
      `/api/predictions/${p1.id}/comments`,
    ).send(body);

    // assert -> the request fails and no comment is saved
    expect(res).to.have.status(400);
    expect(res.body.error).to.equal(
      "Write at least one character before sending.",
    );
    expect((await Prediction.findOne({ id: p1.id })).comments).to.be.empty;
  });

  it("rejects a comment longer than 500 characters", async () => {
    // arrange -> the comment is one character over the limit
    const body = { text: "a".repeat(501) };

    // act -> try to post the comment
    const res = await requestAs(
      u1,
      "post",
      `/api/predictions/${p1.id}/comments`,
    ).send(body);

    // assert -> the request fails and no comment is saved
    expect(res).to.have.status(400);
    expect(res.body.error).to.equal("Keep your comment within 500 characters.");
    expect((await Prediction.findOne({ id: p1.id })).comments).to.be.empty;
  });

  it("rejects a comment from someone outside the group", async () => {
    // arrange -> u3 does not belong to the group containing p1
    const body = { text: "Hello!" };

    // act -> u3 tries to comment on p1
    const res = await requestAs(
      u3,
      "post",
      `/api/predictions/${p1.id}/comments`,
    ).send(body);

    // assert -> the request returns 403 and no comment is saved
    expect(res).to.have.status(403);
    expect(res.body.error).to.equal("You must belong to this group.");
    expect((await Prediction.findOne({ id: p1.id })).comments).to.be.empty;
  });

  it("returns a 404 when the prediction does not exist", async () => {
    // arrange -> use a prediction ID that was never saved
    const missingId = randomUUID();

    // act -> u1 tries to comment on the missing prediction
    const res = await requestAs(
      u1,
      "post",
      `/api/predictions/${missingId}/comments`,
    ).send({ text: "Hello!" });

    // assert -> the prediction was not found
    expect(res).to.have.status(404);
    expect(res.body.error).to.equal("Prediction not found.");
  });

  it("keeps the discussion available after a prediction is resolved", async () => {
    // arrange -> u1 comments before p1 gets its final result
    const path = `/api/predictions/${p1.id}/comments`;
    const before = await requestAs(u1, "post", path).send({
      text: "I think the answer is Yes.",
    });
    expect(before).to.have.status(201);

    const prediction = await Prediction.findOne({ id: p1.id });
    prediction.result = "Yes";
    await prediction.save();

    // act -> u2 comments after p1 is resolved
    const after = await requestAs(u2, "post", path).send({
      text: "Good call!",
    });
    const saved = await Prediction.findOne({ id: p1.id });

    // assert -> both comments are saved in order and p1 keeps its result
    expect(after).to.have.status(201);
    expect(saved.result).to.equal("Yes");
    expect(saved.toPublicPrediction().comments).to.deep.equal([
      before.body,
      after.body,
    ]);
  });
});

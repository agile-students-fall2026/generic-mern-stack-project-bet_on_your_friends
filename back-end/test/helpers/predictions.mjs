import "dotenv/config";
import { use } from "chai";
import { default as chaiHttp, request } from "chai-http";
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import app from "../../app.js";
import User from "../../models/User.js";
import Group from "../../models/Group.js";
import Prediction from "../../models/Prediction.js";

use(chaiHttp);

export function validPrediction() {
  return {
    question: "Will our team finish on Friday?",
    outcomes: ["Yes", "No"],
    deadline: new Date(Date.now() + 172800000).toISOString(),
    stake: 25,
  };
}

export function setupPredictions() {
  const f = { users: [], groups: [] };
  const originalSecret = process.env.JWT_SECRET;
  const originalExpiry = process.env.JWT_EXP_DAYS;
  const balances = [1500, 1200, 2300, 800, 1000];
  let requester;

  before(async () => {
    if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
    process.env.JWT_SECRET = randomUUID();
    process.env.JWT_EXP_DAYS = "1";
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: "bet_on_your_friends_test",
    });
    const names = [
      "Maya Chen",
      "Jordan Lee",
      "Priya Patel",
      "Sam Rivera",
      "Alex Kim",
    ];
    for (const name of names) {
      f.users.push(
        await User.create({
          name,
          email: `predictions-${randomUUID()}@example.com`,
          dateOfBirth: "1992-10-28",
          password: "Password123",
        }),
      );
    }
    await Prediction.init();
    requester = request.execute(app).keepOpen();
  });

  beforeEach(async () => {
    await User.bulkWrite(
      f.users.map((user, index) => ({
        updateOne: {
          filter: { _id: user._id },
          update: { $set: { coinBalance: balances[index] } },
        },
      })),
    );
    f.groups = [];
    for (const members of [f.users.slice(0, 4), [f.users[4]]]) {
      f.groups.push(
        await Group.create({
          name: "Prediction Test Group",
          whoCanInvite: "all",
          inviteCode: randomUUID().slice(0, 6).toUpperCase(),
          adminIds: [members[0]._id],
          memberIds: members.map((user) => user._id),
          memberLimit: 20,
          photoSeed: "prediction-tests",
          openPredictions: members.length === 1 ? 1 : 3,
        }),
      );
    }
    f.group = f.groups[0];
    f.predictions = await Prediction.create(
      [1, 0, 2, 4].map((creator, index) => ({
        ...validPrediction(),
        groupId: f.groups[index === 3 ? 1 : 0].id,
        creatorId: f.users[creator].id,
      })),
    );
  });

  afterEach(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await Prediction.deleteMany({
      groupId: { $in: f.groups.map((group) => group.id) },
    });
    await Group.deleteMany({
      _id: { $in: f.groups.map((group) => group._id) },
    });
  });

  after(async () => {
    try {
      if (requester) await new Promise((resolve) => requester.close(resolve));
      if (mongoose.connection.readyState === 1) {
        await User.deleteMany({
          _id: { $in: f.users.map((user) => user._id) },
        });
      }
    } finally {
      await mongoose.disconnect();
      if (originalSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = originalSecret;
      if (originalExpiry === undefined) delete process.env.JWT_EXP_DAYS;
      else process.env.JWT_EXP_DAYS = originalExpiry;
    }
  });

  f.request = (method, path, user = f.users[0]) =>
    requester[method](path).set(
      "Authorization",
      `Bearer ${user.generateJWT()}`,
    );
  f.snapshot = async () =>
    JSON.stringify({
      predictions: await Prediction.find({
        groupId: { $in: f.groups.map((group) => group.id) },
      })
        .sort("id")
        .lean(),
      users: await User.find({ _id: { $in: f.users.map((user) => user._id) } })
        .select("coinBalance")
        .sort("_id")
        .lean(),
      groups: await Group.find({
        _id: { $in: f.groups.map((group) => group._id) },
      })
        .select("openPredictions")
        .sort("_id")
        .lean(),
    });
  return f;
}

// tests for the middleware that only lets logged-in users through
import "dotenv/config";
import express from "express";
import { use, expect } from "chai";
import { default as chaiHttp, request } from "chai-http";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import User from "../models/User.js";
import requireAuth from "../middleware/requireAuth.js";

use(chaiHttp);

// small app with one protected route that sends back the user the middleware found
const app = express();

app.get("/protected", requireAuth, (req, res) => {
  res.json(req.user.toPublicUser());
});

// send a request to protected route with an optional Authorization header
function visitProtected(authorization) {
  const req = request.execute(app).get("/protected");

  return authorization ? req.set("Authorization", authorization) : req;
}

describe("requireAuth middleware", function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;

  // account saved in test database for every test
  let user;

  // connect to separate test database and save one account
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
  });

  // remove the account + disconnect from database after all tests are completed
  after(async () => {
    if (mongoose.connection.readyState === 1) {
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

  it("lets a valid token through and sets the logged-in user", async () => {
    // arrange -> token given to user after logging in
    const token = user.generateJWT();

    // act -> visit protected route with token
    const res = await visitProtected(`Bearer ${token}`);

    // assert -> middleware found user from token
    expect(res).to.have.status(200);
    expect(res.body).to.include({ id: user.id, email: user.email });
    expect(res.body).to.not.have.property("password");
  });

  it("returns a 401 error when there is no token", async () => {
    // arrange -> no Authorization header

    // act -> visit protected route
    const res = await visitProtected();

    // assert -> asked to log in
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Please log in to continue.");
    expect(res.body.tokenRejected).to.equal(true);
  });

  it("returns a 401 error when the token is not sent as a Bearer token", async () => {
    // arrange -> token without "Bearer " in front of it
    const token = user.generateJWT();

    // act -> visit protected route
    const res = await visitProtected(token);

    // assert -> asked to log in
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Please log in to continue.");
    expect(res.body.tokenRejected).to.equal(true);
  });

  it("returns a 401 error when the token was signed with a different secret", async () => {
    // arrange -> token someone made without knowing JWT_SECRET
    const token = jwt.sign(
      { id: user.id, email: user.email },
      "not-the-real-secret",
    );

    // act -> visit protected route
    const res = await visitProtected(`Bearer ${token}`);

    // assert -> fake token rejected
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Please log in to continue.");
    expect(res.body.tokenRejected).to.equal(true);
  });

  it("returns a 401 error when the token is not a JWT", async () => {
    // arrange -> random text instead of token

    // act -> visit protected route
    const res = await visitProtected("Bearer not-a-token");

    // assert -> invalid token rejected
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Please log in to continue.");
    expect(res.body.tokenRejected).to.equal(true);
  });

  it("returns a 401 error when the token has expired", async () => {
    // arrange -> token that expired one minute ago
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      process.env.JWT_SECRET,
    );

    // act -> visit protected route
    const res = await visitProtected(`Bearer ${token}`);

    // assert -> asked to log in again
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal(
      "Your session has expired. Please log in again.",
    );
    expect(res.body.tokenRejected).to.equal(true);
  });

  it("returns a 401 error when the account no longer exists", async () => {
    // arrange -> real token for an id that isn't in the database
    const token = jwt.sign(
      {
        id: new mongoose.Types.ObjectId().toString(),
        email: "deleted@example.com",
      },
      process.env.JWT_SECRET,
      { expiresIn: "1d" },
    );

    // act -> visit protected route
    const res = await visitProtected(`Bearer ${token}`);

    // assert -> deleted account can't use its old token
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Please log in to continue.");
    expect(res.body.tokenRejected).to.equal(true);
  });
});

// tests for the log in and log out routes
import "dotenv/config";
import { use, expect } from "chai";
import { default as chaiHttp, request } from "chai-http";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import app from "../app.js";
import User from "../models/User.js";

use(chaiHttp);

// password of account saved for log in tests
const password = "Password123";

// send a log in request
function logIn(credentials) {
  return request.execute(app).post("/api/auth/login").send(credentials);
}

describe("POST /api/auth/login", function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;

  // account saved in test database for every log in test
  let user;

  // connect to separate test database before running tests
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

    // save one account to log in with -> log in never changes it, so every test can share it
    // unique email so it never conflicts with other tests
    user = await User.create({
      name: "Jane Doe",
      email: `jane-${randomUUID()}@example.com`,
      dateOfBirth: "1992-10-28",
      password,
    });
  });

  // remove account + disconnect from database after all tests are completed
  after(async () => {
    if (user && mongoose.connection.readyState === 1) {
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

  it("logs in a saved user and sends back their info without the password", async () => {
    // arrange -> email and password of saved account

    // act -> try to log in
    const res = await logIn({ email: user.email, password });

    // assert -> logged in as saved user + password is never sent back
    expect(res).to.have.status(200);
    expect(res.body).to.include({
      id: user.id,
      name: "Jane Doe",
      email: user.email,
      coinBalance: 1000,
    });
    expect(res.body).to.not.have.property("password");
  });

  it("sends back a valid JWT for the logged-in user", async () => {
    // arrange -> email and password of the saved account

    // act -> log in
    const res = await logIn({ email: user.email, password });

    // assert -> token is signed with JWT_SECRET and belongs to this user
    expect(res).to.have.status(200);
    expect(res.body.token).to.be.a("string");

    const token = jwt.verify(res.body.token, process.env.JWT_SECRET);

    expect(token.id).to.equal(user.id);

    // ensure JWT expires after configured number of days
    expect(token.exp - token.iat).to.equal(
      Number(process.env.JWT_EXP_DAYS) * 24 * 60 * 60,
    );

    // password must never be included in JWT
    expect(token).to.not.have.property("password");
  });

  it("logs in when the email has capital letters and spaces", async () => {
    // arrange -> same email typed in a different way
    const email = `  ${user.email.toUpperCase()}  `;

    // act -> try to log in
    const res = await logIn({ email, password });

    // assert -> email was trimmed and lowercased before searching MongoDB
    expect(res).to.have.status(200);
    expect(res.body.id).to.equal(user.id);
  });

  it("returns a 401 error for an email with no account", async () => {
    // arrange -> an email that isn't in the database
    const credentials = {
      email: `nobody-${randomUUID()}@example.com`,
      password,
    };

    // act -> try to log in
    const res = await logIn(credentials);

    // assert -> rejected instead of making a new account
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Incorrect email or password.");
    expect(res.body).to.not.have.property("token");
  });

  it("returns a 401 error when the password is wrong", async () => {
    // arrange -> saved user's email with the wrong password
    const credentials = { email: user.email, password: "WrongPassword123" };

    // act -> try to log in
    const res = await logIn(credentials);

    // assert -> rejected with same error as an unknown email
    expect(res).to.have.status(401);
    expect(res.body.error).to.equal("Incorrect email or password.");
    expect(res.body).to.not.have.property("token");
    expect(res.body).to.not.have.property("tokenRejected");
  });

  it("returns a 400 error when the email or password is empty", async () => {
    // arrange -> email and password fields left blank
    const credentials = { email: "", password: "" };

    // act -> try to log in
    const res = await logIn(credentials);

    // assert -> asked to fill in both fields
    expect(res).to.have.status(400);
    expect(res.body.error).to.equal("Please enter your email and password.");
  });

  it("returns a 400 error when the email is not a valid email address", async () => {
    // arrange -> email without an @ or domain
    const credentials = { email: "jane.doe", password };

    // act -> try to log in
    const res = await logIn(credentials);

    // assert -> asked for a valid email
    expect(res).to.have.status(400);
    expect(res.body.error).to.equal("Please enter a valid email address.");
  });

  it("returns a 400 error when the email or password is not text", async () => {
    // arrange -> a MongoDB query instead of an email, which could match any account
    const credentials = { email: { $gt: "" }, password };

    // act -> try to log in
    const res = await logIn(credentials);

    // assert -> express-validator rejects it before it reaches MongoDB
    expect(res).to.have.status(400);
    expect(res.body.error).to.equal("Please enter your email and password.");
  });
});

describe("POST /api/auth/logout", () => {
  it("responds with a success message", async () => {
    // arrange -> nothing to set up for log out

    // act -> log out
    const res = await request.execute(app).post("/api/auth/logout");

    // assert -> confirms log out was successful
    expect(res).to.have.status(200);
    expect(res.body.message).to.equal("You have been logged out.");
  });
});

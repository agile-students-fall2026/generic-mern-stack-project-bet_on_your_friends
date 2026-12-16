// tests for the create group, my groups, group details, members, invite, group picture, join group, leave group, and leaderboard routes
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
    password: "Password123",
  });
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

// unique 6-character invite code so test groups never conflict with other groups
function testInviteCode() {
  return randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
}

// valid MongoDB id that no group has
const missingGroupId = new mongoose.Types.ObjectId().toString();

describe("Group routes", function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000);

  const originalJWTSecret = process.env.JWT_SECRET;
  const originalJWTExpDays = process.env.JWT_EXP_DAYS;

  // accounts saved in test database for every test
  let maya, jordan, priya, sam, alex;

  // groups saved in test database before each test
  let rivals, gym, family;

  // URLs of uploaded group and profile pictures
  let movieNightPhotoUrl, rivalsPhotoUrl, mayaPhotoUrl;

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

    // ensure unique invite code index has been initialized
    await Group.init();

    maya = await createUser("Maya Chen");
    jordan = await createUser("Jordan Lee");
    priya = await createUser("Priya Patel");
    sam = await createUser("Sam Rivera");
    alex = await createUser("Alex Kim");

    movieNightPhotoUrl = await createImage(maya);
    rivalsPhotoUrl = await createImage(maya);
    mayaPhotoUrl = await createImage(maya);
  });

  // start every test with the same groups
  beforeEach(async () => {
    [rivals, gym, family] = await Group.create([
      // Roommate Rivals -> Maya is the only admin, one spot left
      {
        name: "Roommate Rivals",
        description: "Who will finally clean the kitchen first?",
        whoCanInvite: "all",
        inviteCode: testInviteCode(),
        adminIds: [maya._id],
        memberIds: [maya._id, jordan._id, priya._id, sam._id],
        memberLimit: 5,
        photoSeed: "roommate-rivals",
        openPredictions: 3,
      },
      // Gym Buddies -> full group to test that nobody else can join
      {
        name: "Gym Buddies",
        description: "Who skips leg day first?",
        whoCanInvite: "all",
        inviteCode: testInviteCode(),
        adminIds: [priya._id],
        memberIds: [priya._id, sam._id],
        memberLimit: 2,
        photoSeed: "gym-buddies",
      },
      // Family Group Chat -> group with two admins
      {
        name: "Family Group Chat",
        description: "A place to discuss family matters and share updates.",
        whoCanInvite: "admins",
        inviteCode: testInviteCode(),
        adminIds: [sam._id, alex._id],
        memberIds: [sam._id, alex._id],
        memberLimit: 20,
        photoSeed: "family-group-chat",
      },
    ]);
  });

  // remove every group a test account is in and its predictions -> ensures one test doesn't affect another test
  afterEach(async () => {
    if (mongoose.connection.readyState === 1) {
      const groupIds = [rivals, gym, family]
        .filter(Boolean)
        .map((group) => group.id);

      await Prediction.deleteMany({ groupId: { $in: groupIds } });
      await Group.deleteMany({
        memberIds: {
          $in: [maya, jordan, priya, sam, alex].map((user) => user._id),
        },
      });
    }
  });

  // remove accounts and their images + disconnect from database after all tests are completed
  after(async () => {
    if (mongoose.connection.readyState === 1) {
      const userIds = [maya, jordan, priya, sam, alex]
        .filter(Boolean)
        .map((user) => user._id);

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

  describe("POST /api/groups", () => {
    // valid group details
    function newGroup(changes = {}) {
      return {
        name: "Movie Night",
        description: "Who falls asleep first?",
        whoCanInvite: "admins",
        memberLimit: 6,
        photoSeed: "movie-night",
        ...changes,
      };
    }

    it("creates the group with an invite code and the creator as its admin", async () => {
      // arrange -> valid group details from Maya

      // act -> Maya creates the group
      const res = await requestAs(maya, "post", "/api/groups").send(newGroup());

      // assert -> group was saved with a 6-character code and Maya as its only member and admin
      expect(res).to.have.status(201);
      expect(res.body).to.include({
        name: "Movie Night",
        memberLimit: 6,
        photoUrl: null,
      });
      expect(res.body.inviteCode).to.match(/^[A-Z0-9]{6}$/);
      expect(res.body.adminIds).to.deep.equal([maya.id]);
      expect(res.body.memberIds).to.deep.equal([maya.id]);

      const group = await Group.findById(res.body.id);

      expect(group.name).to.equal("Movie Night");
      expect(group.isAdmin(maya._id)).to.equal(true);
    });

    it("uses the logged-in user as the creator instead of creatorId", async () => {
      // arrange -> Maya's group details with Jordan's id as creatorId
      const body = newGroup({ creatorId: jordan.id });

      // act -> Maya creates the group
      const res = await requestAs(maya, "post", "/api/groups").send(body);

      // assert -> Maya is the creator and Jordan was not added
      expect(res).to.have.status(201);
      expect(res.body.adminIds).to.deep.equal([maya.id]);
      expect(res.body.memberIds).to.deep.equal([maya.id]);
    });

    it("trims the name and description", async () => {
      // arrange -> name and description with spaces around them
      const body = newGroup({
        name: "  Movie Night  ",
        description: "  Who falls asleep first?  ",
      });

      // act -> create the group
      const res = await requestAs(maya, "post", "/api/groups").send(body);

      // assert -> spaces were removed before saving
      expect(res).to.have.status(201);
      expect(res.body).to.include({
        name: "Movie Night",
        description: "Who falls asleep first?",
      });
    });

    it("saves an uploaded group picture with new group", async () => {
      // arrange -> valid group details with an uploaded image's URL
      const body = newGroup({ photoUrl: movieNightPhotoUrl });

      // act -> create group
      const res = await requestAs(maya, "post", "/api/groups").send(body);

      // assert -> uploaded picture was saved with group
      expect(res).to.have.status(201);
      expect(res.body.photoUrl).to.equal(movieNightPhotoUrl);
    });

    it("picks a random group picture when none was sent", async () => {
      // arrange -> group details without a picture
      const body = newGroup({ photoSeed: undefined });

      // act -> create group
      const res = await requestAs(maya, "post", "/api/groups").send(body);

      // assert -> random picture seed was saved
      expect(res).to.have.status(201);
      expect(res.body.photoSeed).to.be.a("string").and.not.equal("");
      expect(res.body.photoUrl).to.equal(null);
    });

    const invalidGroups = [
      // test for group with no name
      {
        problem: "the name is empty",
        changes: { name: "" },
        error: "Enter a group name.",
      },
      // test for group name that isn't text
      {
        problem: "the name is not text",
        changes: { name: { $gt: "" } },
        error: "Enter a group name.",
      },
      // test for group name that is too long
      {
        problem: "the name is longer than 40 characters",
        changes: { name: "a".repeat(41) },
        error: "Group name must be 40 characters or less.",
      },
      // test for group description that is too long
      {
        problem: "the description is longer than 200 characters",
        changes: { description: "a".repeat(201) },
        error: "Description must be 200 characters or less.",
      },
      // test for group member limit below the range
      {
        problem: "the member limit is below 2",
        changes: { memberLimit: 1 },
        error: "Member limit must be a whole number from 2 to 20.",
      },
      // test for group member limit above the range
      {
        problem: "the member limit is above 20",
        changes: { memberLimit: 21 },
        error: "Member limit must be a whole number from 2 to 20.",
      },
      // test for group member limit that isn't a whole number
      {
        problem: "the member limit is not a whole number",
        changes: { memberLimit: 2.5 },
        error: "Member limit must be a whole number from 2 to 20.",
      },
      // test for group member limit sent as text
      {
        problem: "the member limit is not a number",
        changes: { memberLimit: "6" },
        error: "Member limit must be a whole number from 2 to 20.",
      },
      // test for an invite setting that isn't an option
      {
        problem: "who can invite is not an option",
        changes: { whoCanInvite: "everyone" },
        error: "Choose who can invite friends.",
      },
      // test for a random group picture seed that could change the picture URL
      {
        problem: "the picture seed is not letters and numbers",
        changes: { photoSeed: "../movie-night?x=1" },
        error: "Choose a group picture.",
      },
      // test for a random group picture seed that is too long
      {
        problem: "the picture seed is longer than 40 characters",
        changes: { photoSeed: "a".repeat(41) },
        error: "Choose a group picture.",
      },
      // test for a group picture that wasn't uploaded
      {
        problem: "the picture was not uploaded",
        changes: { photoUrl: "https://example.com/movie-night.png" },
        error: "Please choose an image file.",
      },
    ];

    for (const { problem, changes, error } of invalidGroups) {
      it(`returns a 400 error when ${problem}`, async () => {
        // arrange -> valid group details with one invalid field
        const body = newGroup(changes);

        // act -> try to create the group
        const res = await requestAs(maya, "post", "/api/groups").send(body);

        // assert -> error explains which field is invalid and no group was saved
        expect(res).to.have.status(400);
        expect(res.body.error).to.equal(error);
        expect(await Group.countDocuments({ memberIds: maya._id })).to.equal(1);
      });
    }

    it("returns a 401 error without a token", async () => {
      // arrange -> valid group details but no token

      // act -> try to create the group
      const res = await request
        .execute(app)
        .post("/api/groups")
        .send(newGroup());

      // assert -> rejected and no group was saved
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
      expect(
        await Group.exists({ name: "Movie Night", memberIds: maya._id }),
      ).to.equal(null);
    });
  });

  describe("GET /api/users/:userId/groups", () => {
    // valid prediction details with a deadline in 2 days
    const predictionFields = {
      question: "Will Sam clean the kitchen this week?",
      outcomes: ["Yes", "No"],
      deadline: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      stake: 25,
    };

    it("sends back every group the user is a member of", async () => {
      // arrange -> Sam is a member of all three groups and Maya is only in Roommate Rivals

      // act -> get Sam's and Maya's groups
      const samGroups = await requestAs(
        sam,
        "get",
        `/api/users/${sam.id}/groups`,
      );
      const mayaGroups = await requestAs(
        maya,
        "get",
        `/api/users/${maya.id}/groups`,
      );

      // assert -> only their own groups show
      expect(samGroups).to.have.status(200);
      expect(samGroups.body.map((group) => group.id)).to.have.members([
        rivals.id,
        gym.id,
        family.id,
      ]);
      expect(mayaGroups.body.map((group) => group.id)).to.deep.equal([
        rivals.id,
      ]);
      expect(mayaGroups.body[0]).to.include({
        name: "Roommate Rivals",
        photoSeed: "roommate-rivals",
        // no predictions in the group, so its outdated saved count of 3 isn't used
        openPredictions: 0,
      });
    });

    it("updates the open prediction count after a deadline passes", async () => {
      // arrange -> Roommate Rivals has one prediction that is still open
      const prediction = await Prediction.create({
        ...predictionFields,
        groupId: rivals.id,
        creatorId: jordan.id,
      });
      const before = await requestAs(
        maya,
        "get",
        `/api/users/${maya.id}/groups`,
      );

      // act -> deadline passes, then Maya reloads My Groups without opening the group
      await Prediction.updateOne(
        { _id: prediction._id },
        { $set: { deadline: new Date(0) } },
      );
      const after = await requestAs(
        maya,
        "get",
        `/api/users/${maya.id}/groups`,
      );

      // assert -> expired prediction is no longer counted as open
      expect(before).to.have.status(200);
      expect(before.body[0].openPredictions).to.equal(1);
      expect(after).to.have.status(200);
      expect(after.body[0].openPredictions).to.equal(0);
    });

    it("only counts each group's own open predictions", async () => {
      // arrange -> Roommate Rivals has two open, one expired, and one resolved prediction
      // Gym Buddies has one open prediction and Family Group Chat only has an expired one
      await Prediction.create(
        [
          { groupId: rivals.id },
          { groupId: rivals.id },
          { groupId: rivals.id, deadline: new Date(0) },
          { groupId: rivals.id, result: "Yes" },
          { groupId: gym.id },
          { groupId: family.id, deadline: new Date(0) },
        ].map((changes) => ({
          ...predictionFields,
          creatorId: sam.id,
          ...changes,
        })),
      );

      // act -> get Sam's groups
      const res = await requestAs(sam, "get", `/api/users/${sam.id}/groups`);

      // assert -> expired and resolved predictions are left out of every count
      expect(res).to.have.status(200);

      const openCounts = Object.fromEntries(
        res.body.map((group) => [group.id, group.openPredictions]),
      );

      expect(openCounts).to.deep.equal({
        [rivals.id]: 2,
        [gym.id]: 1,
        [family.id]: 0,
      });
    });

    it("returns a 403 error for another user's groups", async () => {
      // arrange -> Alex is logged in but asks for Maya's groups

      // act -> try to get Maya's groups
      const res = await requestAs(alex, "get", `/api/users/${maya.id}/groups`);

      // assert -> only your own groups can be viewed
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You can only view your own groups.");
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token

      // act -> try to get Maya's groups
      const res = await request
        .execute(app)
        .get(`/api/users/${maya.id}/groups`);

      // assert -> rejected
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
    });
  });

  describe("GET /api/groups/:groupId", () => {
    it("sends back the group details to a member", async () => {
      // arrange -> Roommate Rivals with Maya as its admin

      // act -> Jordan gets the group's details
      const res = await requestAs(jordan, "get", `/api/groups/${rivals.id}`);

      // assert -> invite code, invite setting, member limit, and member/admin lists retrieved
      expect(res).to.have.status(200);
      expect(res.body).to.include({
        id: rivals.id,
        inviteCode: rivals.inviteCode,
        whoCanInvite: "all",
        memberLimit: 5,
      });
      expect(res.body.memberIds).to.have.lengthOf(4);
      expect(res.body.adminIds).to.deep.equal([maya.id]);
    });

    it("only sends the invite code to admins when only admins can invite", async () => {
      // arrange -> Jordan joins Family Group Chat as a member, Sam is an admin
      await Group.updateOne(
        { _id: family._id },
        { $push: { memberIds: jordan._id } },
      );

      // every route that sends back a group's details
      async function getGroupResponses(user) {
        const details = await requestAs(
          user,
          "get",
          `/api/groups/${family.id}`,
        );
        const myGroups = await requestAs(
          user,
          "get",
          `/api/users/${user.id}/groups`,
        );
        const predictions = await requestAs(
          user,
          "get",
          `/api/groups/${family.id}/predictions`,
        );

        return [
          details.body,
          myGroups.body.find((group) => group.id === family.id),
          predictions.body.group,
        ];
      }

      // act -> Sam and Jordan get the group from each route
      const adminGroups = await getGroupResponses(sam);
      const memberGroups = await getGroupResponses(jordan);

      // assert -> both get the group but only Sam gets its invite code
      for (const group of adminGroups) {
        expect(group).to.include({
          id: family.id,
          inviteCode: family.inviteCode,
        });
      }

      for (const group of memberGroups) {
        expect(group).to.include({ id: family.id, whoCanInvite: "admins" });
        expect(group).to.not.have.property("inviteCode");
      }
    });

    it("returns a 403 error when the user is not a member", async () => {
      // arrange -> Alex isn't in Roommate Rivals

      // act -> Alex tries to get the group's details
      const res = await requestAs(alex, "get", `/api/groups/${rivals.id}`);

      // assert -> members only error
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You are not a member of this group.");
    });

    it("returns a 404 error when the group does not exist", async () => {
      // arrange -> a group id that isn't saved and one that isn't a MongoDB id

      // act -> try to get the groups' details
      const missing = await requestAs(
        maya,
        "get",
        `/api/groups/${missingGroupId}`,
      );
      const invalid = await requestAs(maya, "get", "/api/groups/not-a-group");

      // assert -> group not found error
      expect(missing).to.have.status(404);
      expect(missing.body.error).to.equal("This group could not be found.");
      expect(invalid).to.have.status(404);
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token

      // act -> try to get the group's details
      const res = await request.execute(app).get(`/api/groups/${rivals.id}`);

      // assert -> rejected
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
    });
  });

  describe("GET /api/groups/:groupId/members", () => {
    it("sends back each member's id, name, and admin status", async () => {
      // arrange -> Roommate Rivals has 4 members with Maya as the only admin

      // act -> get the group's members
      const res = await requestAs(
        maya,
        "get",
        `/api/groups/${rivals.id}/members`,
      );

      // assert -> every member comes back with their name and whether they're an admin
      expect(res).to.have.status(200);
      expect(res.body).to.have.lengthOf(4);
      expect(res.body[0]).to.deep.equal({
        id: maya.id,
        name: "Maya Chen",
        photoUrl: null,
        isAdmin: true,
      });
      expect(res.body[1]).to.deep.equal({
        id: jordan.id,
        name: "Jordan Lee",
        photoUrl: null,
        isAdmin: false,
      });
    });

    it("sends back a member's display name and uploaded profile picture", async () => {
      // arrange -> Maya has a display name and uploaded profile picture
      await User.updateOne(
        { _id: maya._id },
        { displayName: "Maya C.", photoUrl: mayaPhotoUrl },
      );

      // act -> Jordan gets the group's members, then Maya's profile is reset for other tests
      const res = await requestAs(
        jordan,
        "get",
        `/api/groups/${rivals.id}/members`,
      );
      await User.updateOne(
        { _id: maya._id },
        { $unset: { displayName: 1, photoUrl: 1 } },
      );

      // assert -> other members see Maya's display name and picture
      expect(res).to.have.status(200);
      expect(res.body[0]).to.include({
        id: maya.id,
        name: "Maya C.",
        photoUrl: mayaPhotoUrl,
      });
    });

    it("returns a 403 error when the user is not a member", async () => {
      // arrange -> Alex isn't in Roommate Rivals

      // act -> Alex tries to get the group's members
      const res = await requestAs(
        alex,
        "get",
        `/api/groups/${rivals.id}/members`,
      );

      // assert -> members only error
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You are not a member of this group.");
    });

    it("returns a 404 error when the group and its members do not exist", async () => {
      // arrange -> a group id that isn't saved

      // act -> try to get the group's members
      const res = await requestAs(
        maya,
        "get",
        `/api/groups/${missingGroupId}/members`,
      );

      // assert -> group and its members not found error
      expect(res).to.have.status(404);
    });
  });

  describe("GET /api/groups/invite/:inviteCode", () => {
    it("sends back the group for a valid invite code", async () => {
      // arrange -> Alex isn't in Roommate Rivals but has its invite code

      // act -> look up the invite code in lowercase
      const res = await requestAs(
        alex,
        "get",
        `/api/groups/invite/${rivals.inviteCode.toLowerCase()}`,
      );

      // assert -> Roommate Rivals retrieved without the code since Alex isn't a member yet
      expect(res).to.have.status(200);
      expect(res.body).to.include({ id: rivals.id, name: "Roommate Rivals" });
      expect(res.body).to.not.have.property("inviteCode");
    });

    it("returns a 404 error for an invalid invite code", async () => {
      // arrange -> an invite code no group has
      const inviteCode = testInviteCode();

      // act -> look up the invite code
      const res = await requestAs(
        alex,
        "get",
        `/api/groups/invite/${inviteCode}`,
      );

      // assert -> invalid invite error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal(
        "This invite link is invalid or has expired.",
      );
    });

    it("returns a 404 error for an invite code in the wrong format", async () => {
      // arrange -> invite code that isn't 6 letters and numbers
      const inviteCode = encodeURIComponent("ROOM26!");

      // act -> look up the invite code
      const res = await requestAs(
        alex,
        "get",
        `/api/groups/invite/${inviteCode}`,
      );

      // assert -> invalid invite error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal(
        "This invite link is invalid or has expired.",
      );
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token

      // act -> try to look up the invite code
      const res = await request
        .execute(app)
        .get(`/api/groups/invite/${rivals.inviteCode}`);

      // assert -> rejected
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
    });
  });

  describe("POST /api/groups/:groupId/join", () => {
    it("adds the logged-in user to the group instead of userId", async () => {
      // arrange -> Alex has the invite code for Roommate Rivals and sends Jordan's id as userId
      const body = { userId: jordan.id, inviteCode: rivals.inviteCode };

      // act -> Alex joins the group and gets the group's members
      const res = await requestAs(
        alex,
        "post",
        `/api/groups/${rivals.id}/join`,
      ).send(body);
      const members = await requestAs(
        alex,
        "get",
        `/api/groups/${rivals.id}/members`,
      );

      // assert -> Alex was saved as a new non-admin member
      expect(res).to.have.status(200);
      expect(res.body.memberIds).to.include(alex.id);
      expect(members.body).to.deep.include({
        id: alex.id,
        name: "Alex Kim",
        photoUrl: null,
        isAdmin: false,
      });
    });

    it("does not add the user twice when they join again", async () => {
      // arrange -> Alex joins Roommate Rivals, which fills its last spot
      await requestAs(alex, "post", `/api/groups/${rivals.id}/join`).send({
        inviteCode: rivals.inviteCode,
      });

      // act -> Alex joins again without the code since they're already a member
      const res = await requestAs(
        alex,
        "post",
        `/api/groups/${rivals.id}/join`,
      );

      // assert -> still 5 members with Alex only once, not a group full error
      expect(res).to.have.status(200);
      expect(res.body.memberIds).to.have.lengthOf(5);
      expect(
        res.body.memberIds.filter((id) => id === alex.id),
      ).to.have.lengthOf(1);
    });

    it("does not send the invite code to a new member when only admins can invite", async () => {
      // arrange -> Jordan has the invite code for Family Group Chat in lowercase
      const body = { inviteCode: family.inviteCode.toLowerCase() };

      // act -> Jordan joins the group, then sends the join request again
      const joined = await requestAs(
        jordan,
        "post",
        `/api/groups/${family.id}/join`,
      ).send(body);
      const joinedAgain = await requestAs(
        jordan,
        "post",
        `/api/groups/${family.id}/join`,
      ).send(body);

      // assert -> Jordan was added but can't get the code to invite others
      for (const res of [joined, joinedAgain]) {
        expect(res).to.have.status(200);
        expect(res.body.memberIds).to.include(jordan.id);
        expect(res.body).to.not.have.property("inviteCode");
      }
    });

    it("lets a user join a public group without an invite code", async () => {
      // arrange -> Roommate Rivals is public and Alex isn't a member
      await Group.updateOne({ _id: rivals._id }, { visibility: "public" });

      // act -> Alex joins the group without a code
      const res = await requestAs(
        alex,
        "post",
        `/api/groups/${rivals.id}/join`,
      );

      // assert -> Alex was added
      expect(res).to.have.status(200);
      expect(res.body.memberIds).to.include(alex.id);
    });

    const invalidInvites = [
      // test for join request with only the group id
      {
        problem: "the invite code is missing",
        getBody: () => undefined,
        status: 403,
      },
      // test for an empty invite code
      {
        problem: "the invite code is empty",
        getBody: () => ({ inviteCode: "" }),
        status: 403,
      },
      // test for another group's invite code
      {
        problem: "the invite code is for another group",
        getBody: () => ({ inviteCode: family.inviteCode }),
        status: 403,
      },
      // test for an invite code that isn't 6 letters and numbers
      {
        problem: "the invite code is in the wrong format",
        getBody: () => ({ inviteCode: "ROOM26!" }),
        status: 400,
      },
      // test for an invite code that isn't text
      {
        problem: "the invite code is not text",
        getBody: () => ({ inviteCode: { $ne: "" } }),
        status: 400,
      },
      // test for a valid invite code sent in a list
      {
        problem: "the invite code is a list",
        getBody: () => ({ inviteCode: [rivals.inviteCode] }),
        status: 400,
      },
    ];

    for (const { problem, getBody, status } of invalidInvites) {
      it(`returns a ${status} error when ${problem}`, async () => {
        // arrange -> Alex isn't in Roommate Rivals and doesn't have a valid invite code
        const body = getBody();

        // act -> Alex tries to join the group
        const res = await requestAs(
          alex,
          "post",
          `/api/groups/${rivals.id}/join`,
        ).send(body);

        // assert -> invalid invite error with Alex not added
        expect(res).to.have.status(status);
        expect(res.body.error).to.equal(
          "This invite link is invalid or has expired.",
        );
        expect((await Group.findById(rivals._id)).isMember(alex._id)).to.equal(
          false,
        );
      });
    }

    it("returns a 400 error when the group is full", async () => {
      // arrange -> Gym Buddies is full without Alex as a member

      // act -> Alex tries to join the group
      const res = await requestAs(
        alex,
        "post",
        `/api/groups/${gym.id}/join`,
      ).send({ inviteCode: gym.inviteCode });

      // assert -> group full error with Alex not added
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal(
        "This group is full and cannot be joined.",
      );

      const group = await Group.findById(gym._id);

      expect(group.toPublicGroup().memberIds).to.deep.equal([priya.id, sam.id]);
    });

    it("only lets one user take the last spot when two join at once", async () => {
      // arrange -> Roommate Rivals has one spot left and Alex and Taylor aren't members
      const taylor = await createUser("Taylor Brooks");

      try {
        // act -> Alex and Taylor join at the same time
        const results = await Promise.all([
          requestAs(alex, "post", `/api/groups/${rivals.id}/join`).send({
            inviteCode: rivals.inviteCode,
          }),
          requestAs(taylor, "post", `/api/groups/${rivals.id}/join`).send({
            inviteCode: rivals.inviteCode,
          }),
        ]);

        // assert -> one joined, the other got the group full error, and the limit held
        expect(results.map((res) => res.status).sort()).to.deep.equal([
          200, 400,
        ]);

        const group = await Group.findById(rivals._id);

        expect(group.memberIds).to.have.lengthOf(5);
      } finally {
        await User.deleteOne({ _id: taylor._id });
      }
    });

    it("returns a 404 error when the group does not exist", async () => {
      // arrange -> a group id that isn't saved

      // act -> Alex tries to join the group
      const res = await requestAs(
        alex,
        "post",
        `/api/groups/${missingGroupId}/join`,
      );

      // assert -> group not found error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal("This group could not be found.");
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token, Alex's id and a valid invite code in the body
      const body = { userId: alex.id, inviteCode: rivals.inviteCode };

      // act -> try to join Roommate Rivals
      const res = await request
        .execute(app)
        .post(`/api/groups/${rivals.id}/join`)
        .send(body);

      // assert -> rejected and nobody was added
      expect(res).to.have.status(401);
      expect((await Group.findById(rivals._id)).memberIds).to.have.lengthOf(4);
    });
  });

  describe("POST /api/groups/:groupId/leave", () => {
    // send leave group request as a user and get the group from the database
    async function leaveGroup(user, group) {
      const res = await requestAs(
        user,
        "post",
        `/api/groups/${group.id}/leave`,
      );
      const updated = await Group.findById(group._id);

      return { res, group: updated?.toPublicGroup() };
    }

    it("removes a member from the group", async () => {
      // arrange -> Jordan is a member of Roommate Rivals but not an admin

      // act -> Jordan leaves the group
      const { res, group } = await leaveGroup(jordan, rivals);

      // assert -> Jordan has left and Maya is still admin
      expect(res).to.have.status(200);
      expect(res.body.message).to.equal("You left the group.");
      expect(group.memberIds).to.deep.equal([maya.id, priya.id, sam.id]);
      expect(group.adminIds).to.deep.equal([maya.id]);
    });

    it("makes next member admin when last admin leaves", async () => {
      // arrange -> Maya is the only admin of Roommate Rivals and Jordan is next

      // act -> Maya leaves group
      const { res, group } = await leaveGroup(maya, rivals);

      // assert -> Maya has left and Jordan is now group's admin
      expect(res).to.have.status(200);
      expect(group.memberIds).to.deep.equal([jordan.id, priya.id, sam.id]);
      expect(group.adminIds).to.deep.equal([jordan.id]);
    });

    it("deletes the group when its last member leaves", async () => {
      // arrange -> Sam leaves Gym Buddies, so Priya is last member
      await leaveGroup(sam, gym);

      // act -> Priya leaves group
      const { res, group } = await leaveGroup(priya, gym);

      // assert -> group no longer exists
      expect(res).to.have.status(200);
      expect(group).to.equal(undefined);
    });

    it("returns a 400 error when the user is not a member", async () => {
      // arrange -> Alex isn't a member of Roommate Rivals

      // act -> Alex tries to leave group
      const { res, group } = await leaveGroup(alex, rivals);

      // assert -> not a member error
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("You are not a member of this group.");
      expect(group.memberIds).to.deep.equal([
        maya.id,
        jordan.id,
        priya.id,
        sam.id,
      ]);
    });

    it("keeps other admin when one of two admins leaves", async () => {
      // arrange -> Family Group Chat has two admins: Sam and Alex

      // act -> Sam leaves group
      const { res, group } = await leaveGroup(sam, family);

      // assert -> Alex is only member left and is still the only admin
      expect(res).to.have.status(200);
      expect(group.memberIds).to.deep.equal([alex.id]);
      expect(group.adminIds).to.deep.equal([alex.id]);
    });

    it("returns a 404 error when the group does not exist", async () => {
      // arrange -> a group id that isn't saved

      // act -> Maya tries to leave group
      const res = await requestAs(
        maya,
        "post",
        `/api/groups/${missingGroupId}/leave`,
      );

      // assert -> group not found error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal("This group could not be found.");
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token, Jordan's id in the body
      const body = { userId: jordan.id };

      // act -> try to leave Roommate Rivals
      const res = await request
        .execute(app)
        .post(`/api/groups/${rivals.id}/leave`)
        .send(body);

      // assert -> rejected and Jordan is still a member
      expect(res).to.have.status(401);
      expect((await Group.findById(rivals._id)).isMember(jordan._id)).to.equal(
        true,
      );
    });
  });

  describe("PATCH /api/groups/:groupId", () => {
    // send change group picture request as a user
    function changeGroupPhoto(user, photoUrl) {
      return requestAs(user, "patch", `/api/groups/${rivals.id}`).send({
        photoUrl,
      });
    }

    it("lets an admin change the group picture", async () => {
      // arrange -> Maya is admin of Roommate Rivals

      // act -> Maya changes picture
      const res = await changeGroupPhoto(maya, rivalsPhotoUrl);

      // assert -> new picture was saved
      expect(res).to.have.status(200);
      expect(res.body.photoUrl).to.equal(rivalsPhotoUrl);
      expect((await Group.findById(rivals._id)).photoUrl).to.equal(
        rivalsPhotoUrl,
      );
    });

    it("returns a 400 error when the picture was not uploaded", async () => {
      // arrange -> Maya is an admin but picture URL is from another site

      // act -> Maya tries to change picture
      const res = await changeGroupPhoto(
        maya,
        "https://example.com/rivals.png",
      );

      // assert -> image error and picture wasn't changed
      expect(res).to.have.status(400);
      expect(res.body.error).to.equal("Please choose an image file.");
      expect((await Group.findById(rivals._id)).photoUrl).to.equal(null);
    });

    it("returns a 403 error when a member who is not an admin changes the picture", async () => {
      // arrange -> Jordan is a member of Roommate Rivals but not an admin

      // act -> Jordan tries to change picture
      const res = await changeGroupPhoto(jordan, rivalsPhotoUrl);

      // assert -> admin only error and picture wasn't changed
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal(
        "Only admins can change the group picture.",
      );
      expect((await Group.findById(rivals._id)).photoUrl).to.equal(null);
    });

    it("returns a 404 error when the group does not exist", async () => {
      // arrange -> a group id that isn't saved

      // act -> Maya tries to change its picture
      const res = await requestAs(
        maya,
        "patch",
        `/api/groups/${missingGroupId}`,
      ).send({ photoUrl: rivalsPhotoUrl });

      // assert -> group not found error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal("This group could not be found.");
    });

    it("returns a 401 error without a token", async () => {
      // arrange -> no token, Maya's id in the body
      const body = { userId: maya.id, photoUrl: rivalsPhotoUrl };

      // act -> try to change the picture
      const res = await request
        .execute(app)
        .patch(`/api/groups/${rivals.id}`)
        .send(body);

      // assert -> rejected and picture wasn't changed
      expect(res).to.have.status(401);
      expect((await Group.findById(rivals._id)).photoUrl).to.equal(null);
    });
  });

  describe("GET /api/groups/:groupId/leaderboard", () => {
    // Start each test with the same saved coin balances.
    beforeEach(async () => {
      await Promise.all([
        User.updateOne({ _id: maya._id }, { coinBalance: 1200 }),
        User.updateOne({ _id: jordan._id }, { coinBalance: 1100 }),
        User.updateOne({ _id: priya._id }, { coinBalance: 2300 }),
        User.updateOne({ _id: sam._id }, { coinBalance: 800 }),
      ]);
    });

    it("returns group members from highest balance to lowest", async () => {
      // arrange -> the setup gives the four members different balances

      // act -> Jordan opens the group's leaderboard
      const res = await requestAs(
        jordan,
        "get",
        `/api/groups/${rivals.id}/leaderboard`,
      );

      // assert -> only the group's members appear, highest balance first
      expect(res).to.have.status(200);
      expect(res.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        maya.id,
        jordan.id,
        sam.id,
      ]);
    });

    it("returns a 404 for a group that does not exist", async () => {
      // arrange -> missingGroupId is an ID with no saved group

      // act -> Maya requests the leaderboard for that group
      const res = await requestAs(
        maya,
        "get",
        `/api/groups/${missingGroupId}/leaderboard`,
      );

      // assert -> the route returns a group not found error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal("This group could not be found.");
    });

    it("keeps members with equal balances together", async () => {
      // arrange -> give Jordan the same balance as Maya
      await User.updateOne({ _id: jordan._id }, { coinBalance: 1200 });

      // act -> Jordan opens the leaderboard
      const res = await requestAs(
        jordan,
        "get",
        `/api/groups/${rivals.id}/leaderboard`,
      );

      // assert -> tied balances appear next to each other
      expect(res).to.have.status(200);
      expect(res.body.map((member) => member.coinBalance)).to.deep.equal([
        2300, 1200, 1200, 800,
      ]);
    });
    it("returns a 401 when the user is signed out", async () => {
      // arrange -> use a real group without signing in
      const path = `/api/groups/${rivals.id}/leaderboard`;

      // act -> try to open the leaderboard without a token
      const res = await request.execute(app).get(path);

      // assert -> the route asks the user to log in
      expect(res).to.have.status(401);
      expect(res.body.tokenRejected).to.equal(true);
    });

    it("returns a 403 when the user is outside the group", async () => {
      // arrange -> Alex belongs to Family Group Chat
      const path = `/api/groups/${rivals.id}/leaderboard`;

      // act -> Alex tries to open the Roommate Rivals leaderboard
      const res = await requestAs(alex, "get", path);

      // assert -> only members of Roommate Rivals can see its rankings
      expect(res).to.have.status(403);
      expect(res.body.error).to.equal("You are not a member of this group.");
    });

    it("returns a member's saved display name and profile picture", async () => {
      // arrange -> save a display name and profile picture for Maya
      await User.updateOne(
        { _id: maya._id },
        {
          displayName: "Maya C.",
          photoUrl: mayaPhotoUrl,
        },
      );

      try {
        // act -> Jordan opens the leaderboard
        const res = await requestAs(
          jordan,
          "get",
          `/api/groups/${rivals.id}/leaderboard`,
        );

        // assert -> Maya's row shows her saved profile info and balance
        expect(res).to.have.status(200);
        const mayaRow = res.body.find((member) => member.id === maya.id);
        expect(mayaRow).to.deep.equal({
          id: maya.id,
          name: maya.name,
          displayName: "Maya C.",
          photoUrl: mayaPhotoUrl,
          coinBalance: 1200,
        });
      } finally {
        await User.updateOne(
          { _id: maya._id },
          { $unset: { displayName: 1, photoUrl: 1 } },
        );
      }
    });

    it("updates the rankings after a member's balance changes", async () => {
      // arrange -> check the rankings before Sam's balance changes
      const path = `/api/groups/${rivals.id}/leaderboard`;
      const before = await requestAs(jordan, "get", path);

      // act -> raise Sam's balance and load the leaderboard again
      await User.updateOne({ _id: sam._id }, { coinBalance: 2600 });
      const after = await requestAs(jordan, "get", path);

      // assert -> Sam moves ahead of Priya with the updated balance
      expect(before).to.have.status(200);
      expect(before.body[0].id).to.equal(priya.id);
      expect(after).to.have.status(200);
      expect(after.body[0]).to.include({ id: sam.id, coinBalance: 2600 });
    });
    it("returns the right rankings for each group a user belongs to", async () => {
      // arrange -> Sam belongs to Roommate Rivals and Gym Buddies
      const rivalsPath = `/api/groups/${rivals.id}/leaderboard`;
      const gymPath = `/api/groups/${gym.id}/leaderboard`;

      // act -> Sam opens both leaderboards
      const rivalsRes = await requestAs(sam, "get", rivalsPath);
      const gymRes = await requestAs(sam, "get", gymPath);

      // assert -> the member list and order match each selected group
      expect(rivalsRes).to.have.status(200);
      expect(rivalsRes.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        maya.id,
        jordan.id,
        sam.id,
      ]);
      expect(gymRes).to.have.status(200);
      expect(gymRes.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        sam.id,
      ]);
    });

    it("lets a new member see the leaderboard after joining", async () => {
      // arrange -> Alex tries the leaderboard before joining Roommate Rivals
      const path = `/api/groups/${rivals.id}/leaderboard`;
      const before = await requestAs(alex, "get", path);

      // act -> Alex joins and opens the leaderboard again
      const join = await requestAs(
        alex,
        "post",
        `/api/groups/${rivals.id}/join`,
      ).send({ inviteCode: rivals.inviteCode });
      const after = await requestAs(alex, "get", path);

      // assert -> the rankings now include the new member's saved balance
      expect(before).to.have.status(403);
      expect(join).to.have.status(200);
      expect(after).to.have.status(200);
      expect(after.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        maya.id,
        jordan.id,
        alex.id,
        sam.id,
      ]);
      const alexRow = after.body.find((member) => member.id === alex.id);
      expect(alexRow).to.include({
        id: alex.id,
        name: alex.name,
        coinBalance: alex.coinBalance,
      });
    });

    it("removes a member from the leaderboard after they leave", async () => {
      // arrange -> Sam opens the Roommate Rivals leaderboard before leaving
      const path = `/api/groups/${rivals.id}/leaderboard`;
      const before = await requestAs(sam, "get", path);

      // act -> Sam leaves Roommate Rivals and both users check the affected rankings
      const leave = await requestAs(
        sam,
        "post",
        `/api/groups/${rivals.id}/leave`,
      );
      const formerMemberRes = await requestAs(sam, "get", path);
      const remainingMemberRes = await requestAs(maya, "get", path);
      const otherGroupRes = await requestAs(
        sam,
        "get",
        `/api/groups/${gym.id}/leaderboard`,
      );

      // assert -> Sam only loses access to the group he left
      expect(before).to.have.status(200);
      expect(before.body.map((member) => member.id)).to.include(sam.id);
      expect(leave).to.have.status(200);
      expect(formerMemberRes).to.have.status(403);
      expect(remainingMemberRes).to.have.status(200);
      expect(remainingMemberRes.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        maya.id,
        jordan.id,
      ]);
      expect(otherGroupRes).to.have.status(200);
      expect(otherGroupRes.body.map((member) => member.id)).to.deep.equal([
        priya.id,
        sam.id,
      ]);
    });

    it("includes members with zero coins at the bottom of the rankings", async () => {
      // arrange -> Sam has used all of his available coins
      await User.updateOne({ _id: sam._id }, { coinBalance: 0 });
      const path = `/api/groups/${rivals.id}/leaderboard`;

      // act -> Sam checks his place on the leaderboard
      const res = await requestAs(sam, "get", path);

      // assert -> all four members are shown, with Sam last at zero coins
      expect(res).to.have.status(200);
      expect(res.body).to.have.lengthOf(4);
      const lastMember = res.body[res.body.length - 1];
      expect(lastMember).to.include({ id: sam.id, coinBalance: 0 });
    });

    it("returns a 404 when the group ID has the wrong format", async () => {
      // arrange -> the URL has an invalid group ID
      const path = "/api/groups/not-a-group-id/leaderboard";

      // act -> Maya requests the leaderboard
      const res = await requestAs(maya, "get", path);

      // assert -> the route responds with a group not found error
      expect(res).to.have.status(404);
      expect(res.body.error).to.equal("This group could not be found.");
    });
  });
});
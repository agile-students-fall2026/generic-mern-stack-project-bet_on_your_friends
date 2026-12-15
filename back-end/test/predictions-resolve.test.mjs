import { expect } from "chai";
import Prediction from "../models/Prediction.js";
import User from "../models/User.js";
import Group from "../models/Group.js";
import { setupPredictions, validPrediction } from "./helpers/predictions.mjs";

describe("Resolving predictions", function () {
  this.timeout(60000);
  const f = setupPredictions();

  function resolve(outcome = "Yes", user = 1) {
    return f
      .request(
        "post",
        `/api/predictions/${f.predictions[0].id}/resolve`,
        f.users[user],
      )
      .send({ outcome, userId: f.users[1].id });
  }

  async function addBet(user = 0, outcome = "Yes") {
    const res = await f
      .request(
        "post",
        `/api/predictions/${f.predictions[0].id}/bets`,
        f.users[user],
      )
      .send({ outcome, amount: 25 });
    expect(res).to.have.status(200);
  }

  it("saves payouts without losing coins to rounding", async () => {
    await addBet(0, "Yes");
    await addBet(2, "Yes");
    await addBet(3, "No");
    const res = await resolve();
    expect(res).to.have.status(200);
    expect(res.body.prediction.result).to.equal("Yes");
    expect(res.body.prediction.bets.map((bet) => bet.payout)).to.deep.equal([
      37, 38, 0,
    ]);
    const users = await User.find({
      _id: { $in: f.users.map((user) => user._id) },
    });
    expect(
      users.find((user) => user.id === f.users[0].id).coinBalance,
    ).to.equal(1512);
    expect(
      users.find((user) => user.id === f.users[2].id).coinBalance,
    ).to.equal(2313);
    expect(
      users.find((user) => user.id === f.users[3].id).coinBalance,
    ).to.equal(775);
    expect(users.reduce((sum, user) => sum + user.coinBalance, 0)).to.equal(
      6800,
    );
    expect((await Group.findById(f.group._id)).openPredictions).to.equal(2);
    expect((await Prediction.findById(f.predictions[0]._id)).result).to.equal(
      "Yes",
    );
  });

  it("refunds bets when nobody chose the final outcome", async () => {
    await addBet();
    const res = await resolve("No");
    expect(res).to.have.status(200);
    expect(res.body.prediction.refunded).to.equal(true);
    expect(res.body.prediction.bets[0].payout).to.equal(25);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1500);
  });

  it("rejects another resolver, invalid outcomes, and repeat resolution", async () => {
    await addBet();
    const saved = await f.snapshot();
    expect(await resolve("Yes", 0)).to.have.status(403);
    expect(await resolve("Missing")).to.have.status(400);
    expect(await f.snapshot()).to.equal(saved);
    expect(await resolve()).to.have.status(200);
    const resolved = await f.snapshot();
    expect(await resolve()).to.have.status(400);
    expect(await f.snapshot()).to.equal(resolved);
  });

  it("allows resolution without bets", async () => {
    const res = await resolve();
    expect(res).to.have.status(200);
    expect(res.body.prediction.bets).to.deep.equal([]);
    expect((await Group.findById(f.group._id)).openPredictions).to.equal(2);
  });

  it("pays once when resolution is submitted twice at the same time", async () => {
    await addBet();
    const responses = await Promise.all([resolve(), resolve()]);
    expect(responses.map((res) => res.status).sort()).to.deep.equal([200, 400]);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1500);
    expect(
      (await Prediction.findById(f.predictions[0]._id)).bets[0].payout,
    ).to.equal(25);
  });

  it("keeps a simultaneous bet and resolution consistent", async () => {
    const placed = f
      .request("post", `/api/predictions/${f.predictions[0].id}/bets`)
      .send({ outcome: "Yes", amount: 25 });
    const [bet, resolved] = await Promise.all([placed, resolve()]);
    expect(resolved).to.have.status(200);
    expect([200, 400]).to.include(bet.status);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1500);
    const prediction = await Prediction.findById(f.predictions[0]._id);
    expect(prediction.result).to.equal("Yes");
    expect(
      prediction.bets.every((item) => item.payout === item.amount),
    ).to.equal(true);
  });

  it("rolls back every payout if one bettor account is missing", async () => {
    await addBet(0);
    await addBet(2);
    const removedUser = await User.findById(f.users[2]._id).lean();
    await User.deleteOne({ _id: f.users[2]._id });
    try {
      const res = await resolve();
      expect(res).to.have.status(500);
      expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1475);
      const prediction = await Prediction.findById(f.predictions[0]._id);
      expect(prediction.result).to.equal(null);
      expect(prediction.bets.every((bet) => bet.payout === undefined)).to.equal(
        true,
      );
      expect((await Group.findById(f.group._id)).openPredictions).to.equal(3);
    } finally {
      await User.create({ ...removedUser, password: "Password123" });
    }
  });

  it("shows the saved result through My Bets", async () => {
    await addBet();
    expect(await resolve()).to.have.status(200);
    const res = await f.request("get", `/api/users/${f.users[0].id}/bets`);
    expect(res).to.have.status(200);
    expect(res.body).to.have.length(1);
    expect(res.body[0].prediction).to.include({
      id: f.predictions[0].id,
      result: "Yes",
    });
    expect(res.body[0].bet).to.include({ amount: 25, payout: 25 });
  });

  it("still pays a bettor who left the group", async () => {
    await addBet();
    await Group.updateOne(
      { _id: f.group._id },
      { $pull: { memberIds: f.users[0]._id } },
    );
    expect(await resolve()).to.have.status(200);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1500);
    const res = await f.request("get", `/api/users/${f.users[0].id}/bets`);
    expect(res).to.have.status(200);
    expect(res.body[0]).to.include({ canOpen: false });
    expect(res.body[0].bet.payout).to.equal(25);
  });

  it("requires creators to resolve before leaving and still pays a bettor who leaves", async () => {
    await addBet(3);
    const path = `/api/groups/${f.group.id}/leave`;
    const saved = await f.snapshot();
    for (const creator of [0, 1]) {
      const blocked = await f.request("post", path, f.users[creator]);
      expect(blocked).to.have.status(400);
      expect(blocked.body.error).to.equal(
        "Resolve your predictions before leaving this group.",
      );
    }
    expect(await f.snapshot()).to.equal(saved);
    const group = await Group.findById(f.group._id);
    expect(group.isAdmin(f.users[0]._id)).to.equal(true);
    expect(group.memberIds).to.have.length(4);

    expect(await f.request("post", path, f.users[3])).to.have.status(200);
    expect(await resolve()).to.have.status(200);
    expect((await User.findById(f.users[3]._id)).coinBalance).to.equal(800);
    expect(await f.request("post", path, f.users[1])).to.have.status(200);
    expect(
      (await Group.findById(f.group._id)).isMember(f.users[1]._id),
    ).to.equal(false);
  });

  it("only checks unresolved predictions in the group being left", async () => {
    const path = `/api/groups/${f.group.id}`;
    expect(
      await f
        .request("post", `${path}/join`, f.users[4])
        .send({ inviteCode: f.group.inviteCode }),
    ).to.have.status(200);
    expect(await f.request("post", `${path}/leave`, f.users[4])).to.have.status(
      200,
    );
    expect(
      (await Group.findById(f.groups[1]._id)).isMember(f.users[4]._id),
    ).to.equal(true);
    expect((await Prediction.findById(f.predictions[3]._id)).result).to.equal(
      null,
    );
  });

  it("keeps simultaneous prediction creation and leaving consistent", async () => {
    const path = `/api/groups/${f.group.id}`;
    const [created, left] = await Promise.all([
      f
        .request("post", `${path}/predictions`, f.users[3])
        .send(validPrediction()),
      f.request("post", `${path}/leave`, f.users[3]),
    ]);
    if (left.status === 200) {
      expect(created).to.have.status(403);
    } else {
      expect(left).to.have.status(400);
      expect(created).to.have.status(200);
    }
    const group = await Group.findById(f.group._id);
    expect(group.isMember(f.users[3]._id)).to.equal(created.status === 200);
    expect(
      await Prediction.countDocuments({
        groupId: group.id,
        creatorId: f.users[3].id,
      }),
    ).to.equal(created.status === 200 ? 1 : 0);
  });
});

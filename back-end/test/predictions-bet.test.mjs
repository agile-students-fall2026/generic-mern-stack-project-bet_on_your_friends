import { expect } from "chai";
import Prediction from "../models/Prediction.js";
import User from "../models/User.js";
import { setupPredictions, validPrediction } from "./helpers/predictions.mjs";

describe("Placing bets", function () {
  this.timeout(60000);
  const f = setupPredictions();

  function bet(
    user = 0,
    outcome = "Yes",
    amount = 25,
    prediction = f.predictions[0],
  ) {
    return f
      .request("post", `/api/predictions/${prediction.id}/bets`, f.users[user])
      .send({ outcome, amount });
  }

  it("saves the bet and updates only the signed-in balance", async () => {
    const res = await f
      .request("post", `/api/predictions/${f.predictions[0].id}/bets`)
      .send({ userId: f.users[2].id, outcome: "Yes", amount: 25 });
    expect(res).to.have.status(200);
    expect(res.body.user.coinBalance).to.equal(1475);
    expect(res.body.prediction.bets[0]).to.include({
      userId: f.users[0].id,
      outcome: "Yes",
      amount: 25,
    });
    expect(res.body.user).to.not.have.property("password");
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1475);
    expect((await User.findById(f.users[2]._id)).coinBalance).to.equal(2300);
    expect(
      (await Prediction.findById(f.predictions[0]._id)).bets,
    ).to.have.length(1);
  });

  it("accepts a bet using the remaining balance", async () => {
    await User.updateOne(
      { _id: f.users[0]._id },
      { $set: { coinBalance: 25 } },
    );
    expect(await bet()).to.have.status(200);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(0);
  });

  it("rejects creators, outsiders, and invalid bets without changing saved data", async () => {
    const saved = await f.snapshot();
    const invalid = [
      [1, "Yes", 25, 403],
      [4, "Yes", 25, 403],
      [0, "Missing", 25, 400],
      [0, "Yes", 0, 400],
      [0, "Yes", 1.5, 400],
      [0, "Yes", "25", 400],
      [0, "Yes", 50, 400],
    ];
    for (const [user, outcome, amount, status] of invalid) {
      expect(await bet(user, outcome, amount)).to.have.status(status);
    }
    expect(await f.snapshot()).to.equal(saved);
  });

  it("rejects duplicate bets and insufficient coins", async () => {
    expect(await bet()).to.have.status(200);
    await User.updateOne(
      { _id: f.users[2]._id },
      { $set: { coinBalance: 10 } },
    );
    const saved = await f.snapshot();
    expect(await bet(0, "No")).to.have.status(400);
    expect(await bet(2)).to.have.status(400);
    expect(await f.snapshot()).to.equal(saved);
  });

  it("rejects bets after the deadline or resolution", async () => {
    const states = [
      { deadline: new Date(0), result: null },
      { deadline: new Date(Date.now() + 86400000), result: "Yes" },
    ];
    for (const state of states) {
      await Prediction.updateOne(
        { _id: f.predictions[0]._id },
        { $set: state },
      );
      const saved = await f.snapshot();
      expect(await bet()).to.have.status(400);
      expect(await f.snapshot()).to.equal(saved);
    }
  });

  it("deducts once when the same bet is submitted twice at the same time", async () => {
    const responses = await Promise.all([bet(), bet()]);
    expect(responses.map((res) => res.status).sort()).to.deep.equal([200, 400]);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(1475);
    expect(
      (await Prediction.findById(f.predictions[0]._id)).bets,
    ).to.have.length(1);
  });

  it("cannot spend the same remaining coins on two predictions", async () => {
    await User.updateOne(
      { _id: f.users[0]._id },
      { $set: { coinBalance: 25 } },
    );
    const responses = await Promise.all([
      bet(),
      bet(0, "Yes", 25, f.predictions[2]),
    ]);
    expect(responses.map((res) => res.status).sort()).to.deep.equal([200, 400]);
    expect((await User.findById(f.users[0]._id)).coinBalance).to.equal(0);
    const predictions = await Prediction.find({
      _id: { $in: [f.predictions[0]._id, f.predictions[2]._id] },
    });
    expect(
      predictions.reduce(
        (count, prediction) => count + prediction.bets.length,
        0,
      ),
    ).to.equal(1);
  });

  it("does not change a stake underneath a simultaneous bet", async () => {
    const edit = f
      .request("post", `/api/predictions/${f.predictions[0].id}`, f.users[1])
      .send({ ...validPrediction(), stake: 50 });
    const [edited, placed] = await Promise.all([edit, bet()]);
    expect(
      [edited.status, placed.status].filter((status) => status === 200),
    ).to.have.length(1);
    const prediction = await Prediction.findById(f.predictions[0]._id);
    if (placed.status === 200) {
      expect(edited).to.have.status(403);
      expect(prediction.stake).to.equal(25);
    } else {
      expect(placed).to.have.status(400);
      expect(prediction.stake).to.equal(50);
      expect(prediction.bets).to.have.length(0);
    }
  });
});

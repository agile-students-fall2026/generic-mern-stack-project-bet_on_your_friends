import { expect } from "chai";
import { request } from "chai-http";
import app from "../app.js";
import Group from "../models/Group.js";
import Prediction from "../models/Prediction.js";
import { setupPredictions } from "./helpers/predictions.mjs";

describe("Reading predictions", function () {
  this.timeout(60000);
  const f = setupPredictions();

  it("returns only the group predictions and hides database fields, passwords and emails", async () => {
    const res = await f.request(
      "get",
      `/api/groups/${f.group.id}/predictions?userId=${f.users[4].id}`,
    );
    expect(res).to.have.status(200);
    expect(res.body.currentUserId).to.equal(f.users[0].id);
    expect(res.body.predictions.map((item) => item.groupId)).to.deep.equal(
      Array(3).fill(f.group.id),
    );
    expect(
      res.body.users.every(
        (user) =>
          !("password" in user) && !("_id" in user) && !("email" in user),
      ),
    ).to.equal(true);
    expect(
      res.body.predictions.every(
        (prediction) => !("_id" in prediction) && !("__v" in prediction),
      ),
    ).to.equal(true);
  });

  it("updates open counts after resolution or a passed deadline", async () => {
    await Prediction.updateOne(
      { _id: f.predictions[0]._id },
      { $set: { result: "Yes" } },
    );
    await Prediction.updateOne(
      { _id: f.predictions[1]._id },
      { $set: { deadline: new Date(0) } },
    );
    const res = await f.request("get", `/api/groups/${f.group.id}/predictions`);
    expect(res).to.have.status(200);
    expect(res.body.group.openPredictions).to.equal(1);
    expect((await Group.findById(f.group._id)).openPredictions).to.equal(1);
  });

  it("returns saved prediction details and dates", async () => {
    const res = await f.request(
      "get",
      `/api/predictions/${f.predictions[0].id}`,
    );
    expect(res).to.have.status(200);
    expect(res.body.outcomes).to.deep.equal(["Yes", "No"]);
    expect(res.body.bettingClosed).to.equal(false);
    expect(res.body.deadline).to.equal(f.predictions[0].deadline.toISOString());
  });

  it("returns bettor names and stakes for each outcome", async () => {
    const choices = [
      [0, "Yes"],
      [3, "Yes"],
      [2, "No"],
    ];
    for (const [user, outcome] of choices) {
      const bet = await f
        .request(
          "post",
          `/api/predictions/${f.predictions[0].id}/bets`,
          f.users[user],
        )
        .send({ outcome, amount: 25 });
      expect(bet).to.have.status(200);
    }
    const res = await f.request(
      "get",
      `/api/groups/${f.group.id}/predictions`,
      f.users[1],
    );
    expect(res).to.have.status(200);
    const prediction = res.body.predictions.find(
      (item) => item.id === f.predictions[0].id,
    );
    expect(
      prediction.bets.map((bet) => ({
        name: res.body.users.find((user) => user.id === bet.userId)?.name,
        outcome: bet.outcome,
        amount: bet.amount,
      })),
    ).to.have.deep.members([
      { name: "Maya Chen", outcome: "Yes", amount: 25 },
      { name: "Sam Rivera", outcome: "Yes", amount: 25 },
      { name: "Priya Patel", outcome: "No", amount: 25 },
    ]);
  });

  it("rejects missing groups and predictions", async () => {
    for (const path of [
      "/api/groups/missing/predictions",
      "/api/predictions/missing",
    ]) {
      expect(await f.request("get", path)).to.have.status(404);
    }
  });

  it("rejects outsiders and missing tokens", async () => {
    const paths = [
      `/api/groups/${f.group.id}/predictions`,
      `/api/predictions/${f.predictions[0].id}`,
    ];
    for (const path of paths) {
      expect(await f.request("get", path, f.users[4])).to.have.status(403);
      expect(await request.execute(app).get(path)).to.have.status(401);
    }
  });

  it("requires a token before any prediction changes", async () => {
    const path = `/api/predictions/${f.predictions[0].id}`;
    const actions = [
      ["post", `/api/groups/${f.group.id}/predictions`],
      ["post", path],
      ["delete", path],
      ["post", `${path}/bets`],
      ["post", `${path}/resolve`],
    ];
    const saved = await f.snapshot();
    for (const [method, url] of actions) {
      expect(await request.execute(app)[method](url).send({})).to.have.status(
        401,
      );
    }
    expect(await f.snapshot()).to.equal(saved);
  });
});

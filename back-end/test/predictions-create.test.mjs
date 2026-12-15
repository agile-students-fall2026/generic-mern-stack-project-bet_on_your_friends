import { expect } from "chai";
import { request } from "chai-http";
import app from "../app.js";
import Prediction from "../models/Prediction.js";
import Group from "../models/Group.js";
import { setupPredictions, validPrediction } from "./helpers/predictions.mjs";

describe("Creating predictions", function () {
  this.timeout(60000);
  const f = setupPredictions();

  it("saves a prediction and updates the group count", async () => {
    const res = await f
      .request("post", `/api/groups/${f.group.id}/predictions`)
      .send(validPrediction());
    expect(res).to.have.status(201);
    expect(res.body).to.include({
      creatorId: f.users[0].id,
      groupId: f.group.id,
      stake: 25,
    });
    expect(res.body.bets).to.deep.equal([]);
    expect(
      (await Prediction.findOne({ id: res.body.id })).toPublicPrediction(),
    ).to.deep.equal(res.body);
    expect((await Group.findById(f.group._id)).openPredictions).to.equal(4);
  });

  it("accepts the question, outcome, and stake limits", async () => {
    const form = {
      ...validPrediction(),
      question: "a".repeat(250),
      stake: 1000,
      outcomes: ["a".repeat(250), "No", "Maybe", "Later", "Never"],
    };
    const res = await f
      .request("post", `/api/groups/${f.group.id}/predictions`)
      .send(form);
    expect(res).to.have.status(201);
    expect(res.body).to.include({ question: form.question, stake: 1000 });
    expect(res.body.outcomes).to.have.length(5);
  });

  it("rejects invalid fields without changing saved data", async () => {
    const saved = await f.snapshot();
    const invalid = [
      { question: " " },
      { question: "a".repeat(251) },
      { question: { $gt: "" } },
      { outcomes: ["Yes"] },
      { outcomes: ["Yes", " yes "] },
      { outcomes: ["1", "2", "3", "4", "5", "6"] },
      { outcomes: ["Yes", ""] },
      { outcomes: ["a".repeat(251), "No"] },
      { stake: 0 },
      { stake: 1.5 },
      { stake: 1001 },
      { stake: "25" },
      { deadline: "not a date" },
      { deadline: new Date(0).toISOString() },
      { deadline: new Date(Date.now() + 370 * 86400000).toISOString() },
    ];
    for (const fields of invalid) {
      const res = await f
        .request("post", `/api/groups/${f.group.id}/predictions`)
        .send({ ...validPrediction(), ...fields });
      expect(res).to.have.status(400);
    }
    expect(await f.snapshot()).to.equal(saved);
  });

  it("uses the token instead of a supplied creator ID", async () => {
    const res = await f
      .request("post", `/api/groups/${f.group.id}/predictions`)
      .send({
        ...validPrediction(),
        userId: f.users[1].id,
        creatorId: f.users[1].id,
      });
    expect(res).to.have.status(201);
    expect(res.body.creatorId).to.equal(f.users[0].id);
  });

  it("rejects a nonmember and a missing token", async () => {
    const path = `/api/groups/${f.group.id}/predictions`;
    const outside = await f
      .request("post", path, f.users[4])
      .send(validPrediction());
    const anonymous = await request
      .execute(app)
      .post(path)
      .send(validPrediction());
    expect(outside).to.have.status(403);
    expect(anonymous).to.have.status(401);
    expect(await Prediction.countDocuments({ groupId: f.group.id })).to.equal(
      3,
    );
  });
});

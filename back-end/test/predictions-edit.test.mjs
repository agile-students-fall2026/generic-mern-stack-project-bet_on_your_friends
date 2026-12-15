import { expect } from "chai";
import Prediction from "../models/Prediction.js";
import Group from "../models/Group.js";
import { setupPredictions, validPrediction } from "./helpers/predictions.mjs";

describe("Editing and deleting predictions", function () {
  this.timeout(60000);
  const f = setupPredictions();

  it("lets the creator edit and delete before anyone bets", async () => {
    const path = `/api/predictions/${f.predictions[1].id}`;
    const form = {
      ...validPrediction(),
      question: "Updated question?",
      outcomes: ["Friday", "Saturday"],
      stake: 50,
    };
    const edited = await f.request("post", path).send(form);
    const saved = await f.request("get", path);
    expect(edited).to.have.status(200);
    expect(saved.body).to.include({
      question: form.question,
      stake: 50,
      deadline: form.deadline,
    });
    expect(saved.body.outcomes).to.deep.equal(form.outcomes);
    expect((await Prediction.findById(f.predictions[1]._id)).question).to.equal(
      form.question,
    );
    const deleted = await f.request("delete", path);
    expect(deleted).to.have.status(200);
    expect(await Prediction.findById(f.predictions[1]._id)).to.equal(null);
    expect((await Group.findById(f.group._id)).openPredictions).to.equal(2);
  });

  it("rejects invalid edits and another user posing as the creator", async () => {
    const saved = await f.snapshot();
    const invalid = await f
      .request("post", `/api/predictions/${f.predictions[1].id}`)
      .send({ ...validPrediction(), outcomes: ["Yes", "Yes"] });
    const path = `/api/predictions/${f.predictions[0].id}`;
    const edit = await f
      .request("post", path)
      .send({ ...validPrediction(), userId: f.users[1].id });
    const remove = await f
      .request("delete", path)
      .send({ userId: f.users[1].id });
    expect(invalid).to.have.status(400);
    expect(edit).to.have.status(403);
    expect(remove).to.have.status(403);
    expect(await f.snapshot()).to.equal(saved);
  });

  it("blocks changes after bets or resolution", async () => {
    const prediction = f.predictions[1];
    const states = [
      {
        bets: [{ userId: f.users[1].id, outcome: "Yes", amount: 25 }],
        result: null,
      },
      { bets: [], result: "Yes" },
    ];
    for (const state of states) {
      await Prediction.updateOne({ _id: prediction._id }, { $set: state });
      const saved = await f.snapshot();
      const edit = await f
        .request("post", `/api/predictions/${prediction.id}`)
        .send(validPrediction());
      const remove = await f.request(
        "delete",
        `/api/predictions/${prediction.id}`,
      );
      expect(edit).to.have.status(403);
      expect(remove).to.have.status(403);
      expect(await f.snapshot()).to.equal(saved);
    }
  });

  it("keeps saved comments when the prediction is edited", async () => {
    const path = `/api/predictions/${f.predictions[1].id}`;
    const comment = await f
      .request("post", `${path}/comments`)
      .send({ text: "Good luck!" });
    expect(comment).to.have.status(201);
    const edit = await f.request("post", path).send(validPrediction());
    expect(edit).to.have.status(200);
    expect(edit.body.comments).to.deep.equal([comment.body]);
  });
});

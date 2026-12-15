const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// mongoose model for a group
const GroupSchema = new Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 40,
  },
  description: {
    type: String,
    trim: true,
    maxlength: 200,
    default: "",
  },
  visibility: {
    // public groups aren't implemented in the front-end yet
    type: String,
    enum: ["private", "public"],
    default: "private",
  },
  whoCanInvite: {
    // anyone in the group or admins only
    type: String,
    enum: ["all", "admins"],
    required: true,
  },
  inviteCode: {
    type: String,
    unique: true,
    required: true,
    match: /^[A-Z0-9]{6}$/,
  },
  adminIds: [
    {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  memberIds: [
    {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  memberLimit: {
    type: Number,
    required: true,
    min: 2,
    max: 20,
    validate: Number.isInteger,
  },
  photoSeed: {
    // random group picture if none was uploaded
    type: String,
    required: true,
    match: /^[\w-]{1,40}$/,
  },
  photoUrl: {
    // uploaded group picture
    type: String,
    default: null,
  },
  openPredictions: {
    type: Number,
    min: 0,
    default: 0,
  },
});

// check whether a user is a member of the group
GroupSchema.methods.isMember = function (userId) {
  return this.memberIds.some((memberId) => memberId.equals(userId));
};

// check whether a user is an admin of the group
GroupSchema.methods.isAdmin = function (userId) {
  return this.adminIds.some((adminId) => adminId.equals(userId));
};

// check whether a user is allowed to invite friends to the group
GroupSchema.methods.canInvite = function (userId) {
  return (
    this.isMember(userId) &&
    (this.whoCanInvite === "all" || this.isAdmin(userId))
  );
};

// return group information without MongoDB fields
// invite code is only included for a user who is allowed to invite
GroupSchema.methods.toPublicGroup = function (userId) {
  return {
    id: this._id.toString(),
    name: this.name,
    description: this.description,
    visibility: this.visibility,
    whoCanInvite: this.whoCanInvite,
    inviteCode: this.canInvite(userId) ? this.inviteCode : undefined,
    adminIds: this.adminIds.map((adminId) => adminId.toString()),
    memberIds: this.memberIds.map((memberId) => memberId.toString()),
    memberLimit: this.memberLimit,
    photoSeed: this.photoSeed,
    photoUrl: this.photoUrl,
    openPredictions: this.openPredictions,
  };
};

const Group = mongoose.model("Group", GroupSchema);
module.exports = Group;

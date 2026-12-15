// routes for creating, viewing, updating, joining, and leaving groups -> /api/groups
const express = require("express");
const mongoose = require("mongoose");
const { randomInt, randomUUID } = require("crypto");
const { body, matchedData } = require("express-validator");
const { db } = require("../data");
const Group = require("../models/Group.js");
const User = require("../models/User.js");
const Prediction = require("../models/Prediction.js");
const Image = require("../models/Image.js");
const requireAuth = require("../middleware/requireAuth.js");
const validate = require("../middleware/validate.js");

const router = express.Router();

// group name and description character limits
const maxNameLength = 40;
const maxDescriptionLength = 200;

// members per group range
const minMember = 2;
const maxMember = 20;

// who can invite friends (all or admins only)
const inviteOptions = ["all", "admins"];

// characters for invite codes and length
const inviteCodeCharacters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const inviteCodeLength = 6;
const inviteCodePattern = /^[A-Z0-9]{6}$/;

// random group picture seed -> letters, numbers, dashes, and underscores
const photoSeedPattern = /^[\w-]{1,40}$/;

// errors shared by more than one route
const groupNotFound = "This group could not be found.";
const notMember = "You are not a member of this group.";
const notUploadedImage = "Please choose an image file.";
const invalidInvite = "This invite link is invalid or has expired.";

// group fields checked with express-validator before anything reaches MongoDB
const groupValidation = [
  body("name")
    .isString()
    .withMessage("Enter a group name.")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Enter a group name.")
    .bail()
    .isLength({ max: maxNameLength })
    .withMessage(`Group name must be ${maxNameLength} characters or less.`),
  // optional description -> empty when nothing was sent
  body("description")
    .default("")
    .isString()
    .withMessage(
      `Description must be ${maxDescriptionLength} characters or less.`,
    )
    .bail()
    .trim()
    .isLength({ max: maxDescriptionLength })
    .withMessage(
      `Description must be ${maxDescriptionLength} characters or less.`,
    ),
  // member limit must be a whole number in the allowed range
  body("memberLimit")
    .custom(
      (memberLimit) =>
        Number.isInteger(memberLimit) &&
        memberLimit >= minMember &&
        memberLimit <= maxMember,
    )
    .withMessage(
      `Member limit must be a whole number from ${minMember} to ${maxMember}.`,
    ),
  body("whoCanInvite")
    .isString()
    .withMessage("Choose who can invite friends.")
    .bail()
    .isIn(inviteOptions)
    .withMessage("Choose who can invite friends."),
  // random group picture if none was picked
  body("photoSeed")
    .optional({ values: "falsy" })
    .isString()
    .withMessage("Choose a group picture.")
    .bail()
    .trim()
    .matches(photoSeedPattern)
    .withMessage("Choose a group picture."),
  // group picture must be an image uploaded to /api/uploads
  body("photoUrl")
    .optional({ values: "falsy" })
    .custom((photoUrl) => Image.isUploadedImage(photoUrl))
    .withMessage(notUploadedImage),
];

// group picture checked with express-validator before it is saved
const photoValidation = [
  body("photoUrl")
    .custom((photoUrl) => Image.isUploadedImage(photoUrl))
    .withMessage(notUploadedImage),
];

// invite code checked with express-validator before it is compared to the group's code
const joinValidation = [
  body("inviteCode")
    .optional({ values: "falsy" })
    .isString()
    .withMessage(invalidInvite)
    .bail()
    .trim()
    .toUpperCase()
    .matches(inviteCodePattern)
    .withMessage(invalidInvite),
];

// find a group by its id or null if there isn't one
async function findGroup(groupId, session = null) {
  if (!mongoose.isObjectIdOrHexString(groupId)) {
    return null;
  }

  return Group.findById(groupId).session(session);
}

// randomly generated 6-character available invite code
async function createInviteCode() {
  let inviteCode = "";

  for (let i = 0; i < inviteCodeLength; i++) {
    inviteCode += inviteCodeCharacters[randomInt(inviteCodeCharacters.length)];
  }

  // retry if unavailable
  if (await Group.exists({ inviteCode })) {
    return createInviteCode();
  }

  return inviteCode;
}

// log the real problem and send back a general error
function serverError(res, action, err) {
  console.error(`Unable to ${action}:`, err.name, err.message);

  return res
    .status(500)
    .json({ error: `Unable to ${action}. Please try again.` });
}

// create group -> POST /api/groups
// logged-in user from the token is the group's creator
router.post("/", requireAuth, groupValidation, validate, async (req, res) => {
  // trimmed group fields from express-validator
  const { name, description, whoCanInvite, memberLimit, photoSeed, photoUrl } =
    matchedData(req);

  try {
    // public groups are not implement in the frontend, but it is fully extensible in the back-end
    // creator is group's first member and admin
    const group = await Group.create({
      name,
      description,
      visibility: "private",
      whoCanInvite,
      inviteCode: await createInviteCode(),
      adminIds: [req.user._id],
      memberIds: [req.user._id],
      memberLimit,
      photoSeed: photoSeed || randomUUID(),
      photoUrl: photoUrl || null,
    });

    res.status(201).json(group.toPublicGroup(req.user._id));
  } catch (err) {
    return serverError(res, "create group", err);
  }
});

// group from an invite link -> GET /api/groups/invite/:inviteCode
// any logged-in user with the code can see the group so they can join it
router.get("/invite/:inviteCode", requireAuth, async (req, res) => {
  // invite codes are capital letters and numbers so lowercase codes still match
  const inviteCode = req.params.inviteCode.toUpperCase();

  try {
    const group = inviteCodePattern.test(inviteCode)
      ? await Group.findOne({ inviteCode })
      : null;

    // no matching group 404 error
    if (!group) {
      return res.status(404).json({ error: invalidInvite });
    }

    res.json(group.toPublicGroup(req.user._id));
  } catch (err) {
    return serverError(res, "load invite", err);
  }
});

// group details -> GET /api/groups/:groupId
// includes who can invite, member limit, member/admin lists, and invite code if user can invite
router.get("/:groupId", requireAuth, async (req, res) => {
  try {
    const group = await findGroup(req.params.groupId);

    if (!group) {
      return res.status(404).json({ error: groupNotFound });
    }

    // only members can view group details
    if (!group.isMember(req.user._id)) {
      return res.status(403).json({ error: notMember });
    }

    res.json(group.toPublicGroup(req.user._id));
  } catch (err) {
    return serverError(res, "load group", err);
  }
});

// change group picture -> PATCH /api/groups/:groupId with { photoUrl }
router.patch(
  "/:groupId",
  requireAuth,
  photoValidation,
  validate,
  async (req, res) => {
    const { photoUrl } = matchedData(req);

    try {
      const group = await findGroup(req.params.groupId);

      if (!group) {
        return res.status(404).json({ error: groupNotFound });
      }

      // only admins can change group picture
      if (!group.isAdmin(req.user._id)) {
        return res
          .status(403)
          .json({ error: "Only admins can change the group picture." });
      }

      group.photoUrl = photoUrl;
      await group.save();

      res.json(group.toPublicGroup(req.user._id));
    } catch (err) {
      return serverError(res, "change group picture", err);
    }
  },
);

// group members -> GET /api/groups/:groupId/members
router.get("/:groupId/members", requireAuth, async (req, res) => {
  try {
    const group = await findGroup(req.params.groupId);

    if (!group) {
      return res.status(404).json({ error: groupNotFound });
    }

    // only members can view group members
    if (!group.isMember(req.user._id)) {
      return res.status(403).json({ error: notMember });
    }

    // every member's account in one query
    const users = await User.find({ _id: { $in: group.memberIds } });

    // keep members in the order they joined
    const members = group.memberIds.map((memberId) => {
      const member = users.find((user) => user._id.equals(memberId));

      return {
        id: memberId.toString(),
        name: member?.displayName || member?.name || "Unknown member",
        // uploaded profile picture or null for random
        photoUrl: member?.photoUrl ?? null,
        isAdmin: group.isAdmin(memberId),
      };
    });

    res.json(members);
  } catch (err) {
    return serverError(res, "load members", err);
  }
});

// join group -> POST /api/groups/:groupId/join with { inviteCode }
// logged-in user from the token joins the group
router.post(
  "/:groupId/join",
  requireAuth,
  joinValidation,
  validate,
  async (req, res) => {
    const { inviteCode } = matchedData(req);

    try {
      const group = await findGroup(req.params.groupId);

      if (!group) {
        return res.status(404).json({ error: groupNotFound });
      }

      // nothing to add if already a member
      if (group.isMember(req.user._id)) {
        return res.json(group.toPublicGroup(req.user._id));
      }

      // private groups can only be joined with their invite code
      if (group.visibility !== "public" && inviteCode !== group.inviteCode) {
        return res.status(403).json({ error: invalidInvite });
      }

      // add user only if they aren't a member and group isn't full
      const joinedGroup = await Group.findOneAndUpdate(
        {
          _id: group._id,
          memberIds: { $ne: req.user._id },
          $expr: { $lt: [{ $size: "$memberIds" }, "$memberLimit"] },
        },
        { $push: { memberIds: req.user._id } },
        { returnDocument: "after" },
      );

      if (!joinedGroup) {
        const latestGroup = await findGroup(req.params.groupId);

        if (latestGroup?.isMember(req.user._id)) {
          return res.json(latestGroup.toPublicGroup(req.user._id));
        }

        // unable to join if member limit hit
        return res
          .status(400)
          .json({ error: "This group is full and cannot be joined." });
      }

      res.json(joinedGroup.toPublicGroup(req.user._id));
    } catch (err) {
      return serverError(res, "join group", err);
    }
  },
);

// leave group -> POST /api/groups/:groupId/leave
// logged-in user from the token leaves the group
router.post("/:groupId/leave", requireAuth, async (req, res) => {
  try {
    const result = await mongoose.connection.transaction(async (session) => {
      const group = await findGroup(req.params.groupId, session);
      if (!group) return { status: 404, error: groupNotFound };
      if (!group.isMember(req.user._id))
        return { status: 400, error: notMember };

      const unresolved = await Prediction.exists({
        groupId: group.id,
        creatorId: req.user.id,
        result: null,
      }).session(session);
      if (unresolved) {
        return {
          status: 400,
          error: "Resolve your predictions before leaving this group.",
        };
      }

      // remove user from group's members and admins, only if they're a member
      const updatedGroup = await Group.findOneAndUpdate(
        { _id: group._id, memberIds: req.user._id },
        { $pull: { memberIds: req.user._id, adminIds: req.user._id } },
        { returnDocument: "after", session },
      );

      // only members can leave a group
      if (!updatedGroup) return { status: 400, error: notMember };

      if (updatedGroup.memberIds.length === 0) {
        // no one left, so delete
        await Group.deleteOne(
          { _id: group._id, memberIds: { $size: 0 } },
          { session },
        );
      } else if (updatedGroup.adminIds.length === 0) {
        // make next member admin if last admin leaves
        const nextAdminId = updatedGroup.memberIds[0];

        await Group.updateOne(
          { _id: group._id, adminIds: { $size: 0 }, memberIds: nextAdminId },
          { $push: { adminIds: nextAdminId } },
          { session },
        );
      }

      return {};
    });

    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    res.json({ message: "You left the group." });
  } catch (err) {
    return serverError(res, "leave group", err);
  }
});

// leaderboard -> GET /api/groups/:groupId/leaderboard
router.get("/:groupId/leaderboard", requireAuth, async (req, res) => {
  try {
    const group = await findGroup(req.params.groupId);

    if (!group) {
      return res.status(404).json({ error: groupNotFound });
    }

    if (!group.isMember(req.user._id)) {
      return res.status(403).json({ error: notMember });
    }

    // Load the group's saved members, from highest to lowest balance.
    const members = await User.find({ _id: { $in: group.memberIds } })
      .select("name displayName photoUrl coinBalance")
      .sort({ coinBalance: -1, _id: 1 });

    res.json(
      members.map((member) => ({
        id: member.id,
        name: member.name,
        displayName: member.displayName,
        photoUrl: member.photoUrl,
        coinBalance: member.coinBalance,
      })),
    );
  } catch (err) {
    return serverError(res, "load leaderboard", err);
  }
});

module.exports = router;

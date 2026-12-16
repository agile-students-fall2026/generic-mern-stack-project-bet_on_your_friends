// routes for /api/users -> a user's account settings and groups
const express = require("express");
const bcrypt = require("bcryptjs");
const { body, matchedData } = require("express-validator");
const Group = require("../models/Group.js");
const User = require("../models/User.js");
const Image = require("../models/Image.js");
const requireAuth = require("../middleware/requireAuth.js");
const validate = require("../middleware/validate.js");
const mongoose = require("mongoose");
const Prediction = require("../models/Prediction.js");

const router = express.Router();

const {
  validSecurityQuestions,
  hashSecurityQuestions,
  securitySettingsLimiter,
} = require("../utils/securityQuestions.js");

// display name length limits
const minDisplayNameLength = 3;
const maxDisplayNameLength = 30;

// new password length limits
const minPasswordLength = 8;
const maxPasswordLength = 64;

// error for an empty change password form
const missingPasswords = "Please fill in every password field.";

// profile fields checked with express-validator before anything reaches MongoDB
// both fields are optional, so only the fields that were sent are checked and saved
const profileValidation = [
  body("displayName")
    .optional()
    .isString()
    .withMessage(
      `Display name must be at least ${minDisplayNameLength} characters.`,
    )
    .bail()
    // spaces don't count toward minimum
    .custom(
      (displayName) =>
        displayName.replace(/\s/g, "").length >= minDisplayNameLength,
    )
    .withMessage(
      `Display name must be at least ${minDisplayNameLength} characters.`,
    )
    .bail()
    .trim()
    // same character count as the Profile page on the front-end
    .custom((displayName) => displayName.length <= maxDisplayNameLength)
    .withMessage(
      `Display name must be ${maxDisplayNameLength} characters or less.`,
    ),
  // profile picture must be an image uploaded to /api/uploads
  body("photoUrl")
    .optional()
    .custom((photoUrl) => Image.isUploadedImage(photoUrl))
    .withMessage("Please choose an image file."),
];

// change password fields checked with express-validator before anything reaches MongoDB
// password requirements: 8-64 characters, uppercase, lowercase, & a number
const passwordValidation = [
  // all three password fields must be filled in
  body(["currentPassword", "newPassword", "confirmPassword"])
    .isString()
    .withMessage(missingPasswords) // blocks objects such as { "$gt": "" }
    .bail()
    .notEmpty()
    .withMessage(missingPasswords),
  // new password must follow every password rule -> first rule broken is sent back
  body("newPassword")
    // same character count as Create Account and the Profile page on the front-end
    .custom(
      (newPassword) =>
        newPassword.length >= minPasswordLength &&
        newPassword.length <= maxPasswordLength,
    )
    .withMessage(
      `New password must be ${minPasswordLength}-${maxPasswordLength} characters.`,
    )
    .bail()
    .matches(/[A-Z]/)
    .withMessage("New password must include an uppercase letter.")
    .bail()
    .matches(/[a-z]/)
    .withMessage("New password must include a lowercase letter.")
    .bail()
    .matches(/[0-9]/)
    .withMessage("New password must include a number.")
    .bail()
    // bcrypt can hash up to 72 bytes of a password ->
    // prevents bcrypt from silently truncating passwords containing multibyte characters
    .custom((newPassword) => !bcrypt.truncates(newPassword))
    .withMessage("New password is too long."),
  body("confirmPassword")
    .custom(
      (confirmPassword, { req }) => confirmPassword === req.body.newPassword,
    )
    .withMessage("New passwords do not match."),
  // new password is same as current password
  body("newPassword")
    .custom((newPassword, { req }) => newPassword !== req.body.currentPassword)
    .withMessage("New password must be different from your current password."),
];

// security question fields checked before anything reaches MongoDB
const securityQuestionsValidation = [
  body("currentPassword")
    .isString()
    .withMessage("Please enter your current password.")
    .bail()
    .notEmpty()
    .withMessage("Please enter your current password."),
  body("securityQuestions")
    .custom(validSecurityQuestions)
    .withMessage(
      "Please choose two different security questions with different valid answers.",
    ),
];

// userId in the URL must be the logged-in user from the token
// users can only change their own account
function requireOwnAccount(req, res, next) {
  if (req.params.userId !== req.user.id) {
    return res
      .status(403)
      .json({ error: "You can only change your own account." });
  }

  next();
}

// my account -> GET /api/users/:userId
// sends back logged-in user with their latest coin balance
router.get("/:userId", requireAuth, (req, res) => {
  // userId in the URL must be the logged-in user
  if (req.params.userId !== req.user.id) {
    return res
      .status(403)
      .json({ error: "You can only view your own account." });
  }

  // requireAuth already loaded the latest user from MongoDB
  res.json(req.user.toPublicUser());
});

// profile settings -> PATCH /api/users/:userId with { displayName } and/or { photoUrl }
// sends back updated user without their password
router.patch(
  "/:userId",
  requireAuth,
  requireOwnAccount,
  profileValidation,
  validate,
  async (req, res) => {
    // trimmed fields from express-validator -> fields that weren't sent are left out
    const { displayName, photoUrl } = matchedData(req);

    try {
      if (displayName !== undefined) req.user.displayName = displayName;
      if (photoUrl !== undefined) req.user.photoUrl = photoUrl;

      // save changes to MongoDB
      await req.user.save();

      res.json(req.user.toPublicUser());
    } catch (err) {
      console.error("Unable to update profile:", err.name, err.message);

      return res
        .status(500)
        .json({ error: "Unable to update profile. Please try again." });
    }
  },
);

// change password -> PATCH /api/users/:userId/password
// with { currentPassword, newPassword, confirmPassword }
router.patch(
  "/:userId/password",
  requireAuth,
  requireOwnAccount,
  passwordValidation,
  validate,
  async (req, res) => {
    // password fields from express-validator
    const { currentPassword, newPassword } = matchedData(req);

    try {
      // password isn't returned by default, so ask for only the hash to compare it
      const user = await User.findById(req.user._id).select("password");

      // only the account owner, who knows the current password, can change it
      // no tokenRejected -> front-end keeps user logged in so they can fix field
      if (!user.validPassword(currentPassword)) {
        return res
          .status(401)
          .json({ error: "Your current password is incorrect." });
      }

      // save new password to MongoDB
      const passwordHash = await bcrypt.hash(newPassword, 10);
      const result = await User.updateOne(
        {
          _id: user._id,
          password: user.password,
        },
        {
          $set: { password: passwordHash },
        },
      );

      if (result.matchedCount === 0) {
        return res.status(409).json({
          error: "Your password changed. Please try again.",
        });
      }

      res.json({ message: "Password updated." });
    } catch (err) {
      console.error("Unable to change password:", err.name, err.message);

      return res
        .status(500)
        .json({ error: "Unable to change password. Please try again." });
    }
  },
);

// configure security questions for an existing account
// user must know their current password
router.patch(
  "/:userId/security-questions",
  requireAuth,
  requireOwnAccount,
  securitySettingsLimiter,
  securityQuestionsValidation,
  validate,
  async (req, res) => {
    // validated security question fields from express-validator
    const { currentPassword, securityQuestions } = matchedData(req);

    try {
      const user = await User.findById(req.user._id).select("+password");

      if (!user || !user.validPassword(currentPassword)) {
        return res.status(401).json({
          error: "Your current password is incorrect.",
        });
      }

      const hashedQuestions = await hashSecurityQuestions(securityQuestions);

      const result = await User.updateOne(
        {
          _id: user._id,
          password: user.password,
        },
        {
          $set: {
            securityQuestions: hashedQuestions,
          },
        },
      );

      if (result.matchedCount === 0) {
        return res.status(409).json({
          error: "Your password changed. Please try again.",
        });
      }

      res.json({
        message: "Security questions updated.",
      });
    } catch (err) {
      console.error("Unable to update security questions:", err.name);

      return res.status(500).json({
        error: "Unable to update security questions. Please try again.",
      });
    }
  },
);

// my groups -> GET /api/users/:userId/groups
// only the logged-in user from the token can see their groups
router.get("/:userId/groups", requireAuth, async (req, res) => {
  // userId in the URL must be the logged-in user
  if (req.params.userId !== req.user.id) {
    return res
      .status(403)
      .json({ error: "You can only view your own groups." });
  }

  try {
    const userGroups = await Group.find({ memberIds: req.user._id });

    // every group's open predictions in one query
    // saved counts can be outdated because deadlines pass without updating the group
    const openPredictions = await Prediction.find({
      groupId: { $in: userGroups.map((group) => group.id) },
      result: null,
      deadline: { $gt: new Date() },
    })
      .select("groupId")
      .lean();

    for (const group of userGroups) {
      group.openPredictions = openPredictions.filter(
        (prediction) => prediction.groupId === group.id,
      ).length;
    }

    res.json(userGroups.map((group) => group.toPublicGroup(req.user._id)));
  } catch (err) {
    console.error("Unable to load groups:", err.name, err.message);

    return res
      .status(500)
      .json({ error: "Unable to load groups. Please try again." });
  }
});

// my bets -> GET /api/users/:userId/bets
router.get("/:userId/bets", requireAuth, async (req, res) => {
  const userId = req.user.id;

  if (req.params.userId !== userId) {
    return res.status(403).json({ error: "You can only view your own bets." });
  }

  try {
    // Look up bets across all predictions, including groups the user left.
    const predictions = await Prediction.find({ "bets.userId": userId })
      .select("id groupId question result refunded bets")
      .lean();

    // Load the groups in one query. A group may have been deleted.
    const groupIds = [
      ...new Set(predictions.map((prediction) => prediction.groupId)),
    ].filter((groupId) => mongoose.isObjectIdOrHexString(groupId));
    const groups = await Group.find({ _id: { $in: groupIds } }).select(
      "name memberIds",
    );
    const groupsById = new Map(groups.map((group) => [group.id, group]));

    const rows = predictions.map((prediction) => {
      const group = groupsById.get(prediction.groupId.toLowerCase());
      const bet = prediction.bets.find((item) => item.userId === userId);

      return {
        groupId: prediction.groupId,
        group: group ? { name: group.name } : null,
        canOpen: Boolean(group?.isMember(req.user._id)),
        prediction: {
          id: prediction.id,
          question: prediction.question,
          result: prediction.result,
          refunded: prediction.refunded,
        },
        bet,
      };
    });

    // Sort by when this user placed each bet, newest first.
    rows.sort((first, second) => {
      const firstDate = new Date(first.bet.placedAt || 0).getTime();
      const secondDate = new Date(second.bet.placedAt || 0).getTime();

      return secondDate - firstDate;
    });

    res.json(rows);
  } catch (err) {
    console.error("Unable to load bets:", err.name, err.message);
    return res
      .status(500)
      .json({ error: "Unable to load bets. Please try again." });
  }
});

module.exports = router;
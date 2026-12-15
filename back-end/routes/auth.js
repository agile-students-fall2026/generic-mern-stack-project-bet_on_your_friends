// routes for /api/auth -> logging in, logging out, + creating account
const express = require("express");
const bcrypt = require("bcryptjs");
const { body, matchedData } = require("express-validator");
const User = require("../models/User.js");
const validate = require("../middleware/validate.js");

const router = express.Router();

const {
  validSecurityQuestions,
  hashSecurityQuestions,
  verifySecurityQuestions,
  resetIpLimiter,
  resetAccountLimiter,
} = require("../utils/securityQuestions.js");

// same email check as the Login page on the front-end
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// error for empty log in form
const missingLoginFields = "Please enter your email and password.";

// log in fields checked with express-validator before anything reaches MongoDB
// password is checked first so an empty form gets the "Please enter your email and password." error
const loginValidation = [
  body("password")
    .isString()
    .withMessage(missingLoginFields) // blocks objects such as { "$gt": "" }
    .bail()
    .notEmpty()
    .withMessage(missingLoginFields),
  body("email")
    .isString()
    .withMessage(missingLoginFields)
    .bail()
    .trim()
    .notEmpty()
    .withMessage(missingLoginFields)
    .bail()
    .toLowerCase()
    .matches(emailPattern)
    .withMessage("Please enter a valid email address."),
];

// log in -> POST /api/auth/login with { email, password }
// sends back user without their password and a JWT for every later request
router.post("/login", loginValidation, validate, async (req, res) => {
  // trimmed, lowercase email and password from express-validator
  const { email, password } = matchedData(req);

  try {
    // password isn't returned by default, so ask for it to compare hashes
    const user = await User.findOne({ email }).select("+password");

    // same error for unknown email and wrong password
    if (!user || !user.validPassword(password)) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    // token proves who user is, signed with JWT_SECRET from .env
    const token = user.generateJWT();

    // same shape as creating an account
    res.json({
      ...user.toPublicUser(),
      token,
    });
  } catch (err) {
    console.error("Unable to log in:", err.name, err.message);

    return res.status(500).json({
      error: "Unable to log in. Please try again.",
    });
  }
});

// log out -> POST /api/auth/logout
// JWTs aren't saved on back-end, so front-end logs out by removing token
router.post("/logout", (req, res) => {
  res.json({ message: "You have been logged out." });
});

// check whether the user is at least 21 years old or not
// same validation logic as the Create Account page on the front-end
function isOldEnough(dateOfBirth) {
  // first make sure the input is a date in YYYY-MM-DD format
  if (
    typeof dateOfBirth !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)
  ) {
    return false;
  }

  // input is valid so we continue
  const [year, month, day] = dateOfBirth.split("-").map(Number);
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  const today = new Date();

  // prevent user from inputting a non-date date of birth or a date in the future
  // e.g. putting in "hello world" or 11/01/3005 as your DOB will not go through
  if (
    Number.isNaN(birthDate.getTime()) ||
    birthDate.getFullYear() !== year ||
    birthDate.getMonth() + 1 !== month ||
    birthDate.getDate() !== day ||
    birthDate > today
  ) {
    return false;
  }

  // calculate how old the user currently is
  let age = today.getFullYear() - year;

  // subtract one if the user has not had their birthday this year
  // e.g. someone turning 21 tomorrow is still 20 today
  if (
    today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day)
  ) {
    age--;
  }

  return age >= 21;
}

// create account -> POST /api/auth/signup
// sends back the newly created user without their password
router.post("/signup", async (req, res) => {
  // database operations return promises -> async to use await
  const {
    name,
    email,
    dateOfBirth,
    password,
    confirmPassword,
    securityQuestions,
  } = req.body ?? {};

  // all fields must have values before the account can be created
  // req.body may be undefined if the client did not send JSON
  if (
    [name, email, dateOfBirth, password, confirmPassword].some(
      (value) => typeof value !== "string" || value.trim() === "",
    )
  ) {
    return res.status(400).json({
      error: "Please fill in every field.",
    });
  }

  // name must be 3-30 characters, not counting spaces
  const nameLength = name.replace(/\s/g, "").length;

  if (nameLength < 3 || nameLength > 30) {
    return res.status(400).json({
      error: "Please enter your full name.",
    });
  }

  // convert email to lowercase + remove spaces around it
  const normalizedEmail = email.trim().toLowerCase();

  // invalid email check
  // reuse emailPattern already defined above Login route
  if (!emailPattern.test(normalizedEmail)) {
    return res.status(400).json({
      error: "Please enter a valid email address.",
    });
  }

  // user must be at least 21 years old
  // we can't just rely on front-end because someone can send a POST request directly
  if (!isOldEnough(dateOfBirth)) {
    return res.status(400).json({
      error: "You must be at least 21 years old.",
    });
  }

  // password requirements: 8-64 characters, uppercase, lowercase, & a number
  // same requirements as existing Create Account page
  const passwordValid =
    password.length >= 8 &&
    password.length <= 64 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    // bcrypt can hash up to 72 bytes of a password ->
    // condition prevents bcrypt from silently truncating passwords
    // containing multibyte characters
    !bcrypt.truncates(password);

  if (!passwordValid) {
    return res.status(400).json({
      error: "Password does not meet the requirements.",
    });
  }

  // check whether both passwords match
  if (password !== confirmPassword) {
    return res.status(400).json({
      error: "Passwords do not match.",
    });
  }

  // user must choose two different security questions
  // and provide a valid answer for each question
  if (!validSecurityQuestions(securityQuestions)) {
    return res.status(400).json({
      error:
        "Please choose two different security questions with different answers.",
    });
  }

  // all requirements were met, so create new account
  try {
    // make sure unique email index has been initialized
    await User.init();

    // check whether email is already registered in MongoDB
    const emailAlreadyRegistered = await User.findOne({
      email: normalizedEmail,
    });

    if (emailAlreadyRegistered) {
      return res.status(409).json({
        error: "This email is already associated with an account.",
      });
    }

    // create new user using mongoose user model
    const newUser = new User({
      name: name.trim(),
      email: normalizedEmail,
      dateOfBirth,
      password,
      securityQuestions: await hashSecurityQuestions(securityQuestions),
    });

    // make sure JWT configuration is valid before saving account
    if (
      !process.env.JWT_SECRET ||
      !/^[1-9]\d*$/.test(process.env.JWT_EXP_DAYS ?? "")
    ) {
      throw new Error("JWT configuration is missing or invalid");
    }

    // save account to MongoDB
    // user model hashes password before saving
    await newUser.save();

    // generate a JWT so user can log in after creating account
    const token = newUser.generateJWT();

    // new account was successfully created,
    // send back new user without their password
    res.status(201).json({
      ...newUser.toPublicUser(),
      token,
    });
  } catch (err) {
    // MongoDB duplicate key error -> 2 accounts cannot have same email
    if (err.code === 11000) {
      return res.status(409).json({
        error: "This email is already associated with an account.",
      });
    }

    console.error("Unable to create account:", err.name, err.message);

    return res.status(500).json({
      // fall back in case all else goes wrong (internal server error)
      error: "Unable to create account. Please try again.",
    });
  }
});

// password reset -> POST /api/auth/reset-password
const resetPasswordValidation = [
  body("email")
    .isString()
    .withMessage("Please enter a valid email address.")
    .bail()
    .trim()
    .toLowerCase()
    .matches(emailPattern)
    .withMessage("Please enter a valid email address."),
  body("securityQuestions")
    .custom(validSecurityQuestions)
    .withMessage("Please provide answers to both security questions."),
  body("newPassword")
    .isString()
    .withMessage("Password does not meet the requirements.")
    .bail()
    .custom((password) => password.length >= 8 && password.length <= 64)
    .withMessage("Password does not meet the requirements.")
    .bail()
    .matches(/[A-Z]/)
    .withMessage("Password must include an uppercase letter.")
    .matches(/[a-z]/)
    .withMessage("Password must include a lowercase letter.")
    .matches(/[0-9]/)
    .withMessage("Password must include a number.")
    .custom((password) => !bcrypt.truncates(password))
    .withMessage("Password is too long."),
  body("confirmPassword")
    .custom(
      (confirmPassword, { req }) => confirmPassword === req.body.newPassword,
    )
    .withMessage("Passwords do not match."),
];

router.post(
  "/reset-password",
  resetIpLimiter,
  resetPasswordValidation,
  validate,
  resetAccountLimiter,
  async (req, res) => {
    // validated password reset fields from express-validator
    const { email, securityQuestions, newPassword } = matchedData(req);

    const incorrectAnswers = "Incorrect email or security question answers.";

    try {
      // retrieve fields that are normally hidden from queries
      const user = await User.findOne({ email }).select(
        "+securityQuestions +password",
      );

      // both answers must match each questions
      const answersValid = await verifySecurityQuestions(
        user?.securityQuestions,
        securityQuestions,
      );

      // same error for unknown email and incorrect answers
      if (!user || !answersValid) {
        return res.status(401).json({
          error: incorrectAnswers,
        });
      }

      // new password cannot be the same as the old password
      if (user.validPassword(newPassword)) {
        return res.status(400).json({
          error: "New password must be different from your current password.",
        });
      }

      // updateOne does not run the User pre-save hook
      // so hash the new password before updating MongoDB
      const passwordHash = await bcrypt.hash(newPassword, 10);

      // ensure credentials haven't changed since we verified them
      const result = await User.updateOne(
        {
          _id: user._id,
          password: user.password,
          securityQuestions: {
            $all: user.securityQuestions.map((question) => ({
              $elemMatch: {
                questionId: question.questionId,
                answerHash: question.answerHash,
              },
            })),
          },
        },
        {
          $set: { password: passwordHash },
          $inc: { sessionVersion: 1 },
        },
      );

      if (result.matchedCount === 0) {
        return res.status(409).json({
          error: "Your account information changed. Please try again.",
        });
      }

      // old JWTs no longer work after sessionVersion increases
      res.json({
        message: "Password reset successfully. Please log in.",
      });
    } catch (err) {
      // avoid logging sensitive recovery information
      console.error("Unable to reset password:", err.name);

      return res.status(500).json({
        error: "Unable to reset password. Please try again.",
      });
    }
  },
);

module.exports = router;

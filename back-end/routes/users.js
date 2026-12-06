// routes for /api/users -> a user's account settings and groups
const express = require('express')
const bcrypt = require('bcryptjs')
const { body, matchedData } = require('express-validator')
const { db, isUploadedImage } = require('../data')
const Group = require('../models/Group.js')
const User = require('../models/User.js')
const requireAuth = require('../middleware/requireAuth.js')
const validate = require('../middleware/validate.js')

const router = express.Router()

// display name length limits
const minDisplayNameLength = 3
const maxDisplayNameLength = 30

// new password length limits
const minPasswordLength = 8
const maxPasswordLength = 64

// error for an empty change password form
const missingPasswords = 'Please fill in every password field.'

// profile fields checked with express-validator before anything reaches MongoDB
// both fields are optional, so only the fields that were sent are checked and saved
const profileValidation = [
  body('displayName')
    .optional()
    .isString().withMessage(`Display name must be at least ${minDisplayNameLength} characters.`)
    .bail()
    // spaces don't count toward minimum
    .custom((displayName) => displayName.replace(/\s/g, '').length >= minDisplayNameLength)
    .withMessage(`Display name must be at least ${minDisplayNameLength} characters.`)
    .bail()
    .trim()
    // same character count as the Profile page on the front-end
    .custom((displayName) => displayName.length <= maxDisplayNameLength)
    .withMessage(`Display name must be ${maxDisplayNameLength} characters or less.`),
  // profile picture must be an image uploaded to /api/uploads
  body('photoUrl')
    .optional()
    .custom(isUploadedImage).withMessage('Please choose an image file.')
]

// change password fields checked with express-validator before anything reaches MongoDB
// password requirements: 8-64 characters, uppercase, lowercase, & a number
const passwordValidation = [
  // all three password fields must be filled in
  body(['currentPassword', 'newPassword', 'confirmPassword'])
    .isString().withMessage(missingPasswords) // blocks objects such as { "$gt": "" }
    .bail()
    .notEmpty().withMessage(missingPasswords),
  // new password must follow every password rule -> first rule broken is sent back
  body('newPassword')
    // same character count as Create Account and the Profile page on the front-end
    .custom((newPassword) =>
      newPassword.length >= minPasswordLength && newPassword.length <= maxPasswordLength
    )
    .withMessage(`New password must be ${minPasswordLength}-${maxPasswordLength} characters.`)
    .bail()
    .matches(/[A-Z]/).withMessage('New password must include an uppercase letter.')
    .bail()
    .matches(/[a-z]/).withMessage('New password must include a lowercase letter.')
    .bail()
    .matches(/[0-9]/).withMessage('New password must include a number.')
    .bail()
    // bcrypt can hash up to 72 bytes of a password ->
    // prevents bcrypt from silently truncating passwords containing multibyte characters
    .custom((newPassword) => !bcrypt.truncates(newPassword))
    .withMessage('New password is too long.'),
  body('confirmPassword')
    .custom((confirmPassword, { req }) => confirmPassword === req.body.newPassword)
    .withMessage('New passwords do not match.'),
  // new password is same as current password
  body('newPassword')
    .custom((newPassword, { req }) => newPassword !== req.body.currentPassword)
    .withMessage('New password must be different from your current password.')
]

// userId in the URL must be the logged-in user from the token
// users can only change their own account
function requireOwnAccount(req, res, next) {
  if (req.params.userId !== req.user.id) {
    return res.status(403).json({ error: 'You can only change your own account.' })
  }

  next()
}

// profile settings -> PATCH /api/users/:userId with { displayName } and/or { photoUrl }
// sends back updated user without their password
router.patch(
  '/:userId',
  requireAuth,
  requireOwnAccount,
  profileValidation,
  validate,
  async (req, res) => {
    // trimmed fields from express-validator -> fields that weren't sent are left out
    const { displayName, photoUrl } = matchedData(req)

    try {
      if (displayName !== undefined) req.user.displayName = displayName
      if (photoUrl !== undefined) req.user.photoUrl = photoUrl

      // save changes to MongoDB
      await req.user.save()

      res.json(req.user.toPublicUser())
    } catch (err) {
      console.error('Unable to update profile:', err.name, err.message)

      return res.status(500).json({ error: 'Unable to update profile. Please try again.' })
    }
  }
)

// change password -> PATCH /api/users/:userId/password
// with { currentPassword, newPassword, confirmPassword }
router.patch(
  '/:userId/password',
  requireAuth,
  requireOwnAccount,
  passwordValidation,
  validate,
  async (req, res) => {
    // password fields from express-validator
    const { currentPassword, newPassword } = matchedData(req)

    try {
      // password isn't returned by default, so ask for only the hash to compare it
      const user = await User.findById(req.user._id).select('password')

      // only the account owner, who knows the current password, can change it
      // no tokenRejected -> front-end keeps user logged in so they can fix field
      if (!user.validPassword(currentPassword)) {
        return res.status(401).json({ error: 'Your current password is incorrect.' })
      }

      // save new password to MongoDB
      // user model hashes password before saving, so logging in now needs the new one
      user.password = newPassword
      await user.save()

      res.json({ message: 'Password updated.' })
    } catch (err) {
      console.error('Unable to change password:', err.name, err.message)

      return res.status(500).json({ error: 'Unable to change password. Please try again.' })
    }
  }
)

// my groups -> GET /api/users/:userId/groups
// only the logged-in user from the token can see their groups
router.get('/:userId/groups', requireAuth, async (req, res) => {
  // userId in the URL must be the logged-in user
  if (req.params.userId !== req.user.id) {
    return res.status(403).json({ error: 'You can only view your own groups.' })
  }

  try {
    const userGroups = await Group.find({ memberIds: req.user._id })

    res.json(userGroups.map((group) => group.toPublicGroup()))
  } catch (err) {
    console.error('Unable to load groups:', err.name, err.message)

    return res.status(500).json({ error: 'Unable to load groups. Please try again.' })
  }
})

// my bets -> GET /api/users/:userId/bets
router.get('/:userId/bets', (req, res) => {
  const user = db.users.find((account) => account.id === req.params.userId)

  if (!user) {
    return res.status(404).json({ error: 'This account does not exist.' })
  }

  const rows = []

  // Look through all predictions so bets still show up after someone leaves a group.
  for (const prediction of db.predictions) {
    const bet = prediction.bets.find((item) => item.userId === user.id)

    if (!bet) continue

    const group = db.groups.find((item) => item.id === prediction.groupId)

    // Keep the details My Bets needs to show the bet and its result.
    rows.push({
      groupId: prediction.groupId,
      group: group ? { name: group.name } : null,
      // The page uses this to decide whether to show "View prediction."
      canOpen: Boolean(group?.memberIds.includes(user.id)),
      prediction: {
        id: prediction.id,
        question: prediction.question,
        result: prediction.result,
        refunded: prediction.refunded
      },
      bet
    })
  }

  // Show the newest bets first and put bets without a date at the bottom.
  rows.sort((first, second) => {
    const firstDate = new Date(first.bet.placedAt || 0).getTime()
    const secondDate = new Date(second.bet.placedAt || 0).getTime()

    return secondDate - firstDate
  })

  res.json(rows)
})

module.exports = router
// a mongoose model of a user
const mongoose = require('mongoose')
const Schema = mongoose.Schema
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')

const { questionIds } = require('../utils/securityQuestions.js')

// security questions and hashed answers stored with each user
const SecurityQuestionSchema = new Schema({
  questionId: {
    type: String,
    enum: questionIds,
    required: true
  },
  answerHash: {
    type: String,
    required: true
  }
}, { _id: false })

// mongoose model for a user
const UserSchema = new Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    unique: true,
    required: true,
    lowercase: true,
    trim: true
  },
  dateOfBirth: { // remember that DOB will always be 21 years or older
    type: String,
    required: true
  },
  password: {
    type: String,
    required: true,
    select: false
  },
  coinBalance: {
    type: Number,
    default: 1000
  },
  displayName: {
    type: String
  },
  photoUrl: {
    type: String
  },
  securityQuestions: {
    type: [SecurityQuestionSchema],
    select: false,
    default: undefined
  },
  sessionVersion: {
    type: Number,
    default: 0
  }
})

// hash password before user is saved
UserSchema.pre('save', async function () {
  const user = this

  // if password has not changed, no need to hash it
  if (!user.isModified('password')) return

  // hash password before saving it to database
  if (bcrypt.truncates(user.password)) {
    throw new Error('Password exceeds the bcrypt length limit')
  }

  user.password = await bcrypt.hash(user.password, 10)
})

// compare a given password with database hash
UserSchema.methods.validPassword = function (password) {
  // prevent bcrypt from silently truncating passwords
  if (typeof password !== 'string' || bcrypt.truncates(password)) {
    return false
  }

  return bcrypt.compareSync(password, this.password)
}

// return JWT token for user
UserSchema.methods.generateJWT = function () {
  return jwt.sign(
    {
      id: this._id.toString(),
      email: this.email,
      sessionVersion: this.sessionVersion ?? 0
    },
    process.env.JWT_SECRET,
    { expiresIn: `${process.env.JWT_EXP_DAYS}d` }
  )
}

// return user information without sensitive data
UserSchema.methods.toPublicUser = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    coinBalance: this.coinBalance,
    displayName: this.displayName,
    photoUrl: this.photoUrl
  }
}

// create model from this schema
const User = mongoose.model('User', UserSchema)

// export the model
module.exports = User
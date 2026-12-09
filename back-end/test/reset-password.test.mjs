import 'dotenv/config'
import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import app from '../app.js'
import User from '../models/User.js'

use(chaiHttp)

const oldPassword = 'Password123'
const newPassword = 'NewPassword456'

const securityQuestions = [
  { questionId: 'first-pet', answer: 'PrivateAnswerOne' },
  { questionId: 'first-school', answer: 'PrivateAnswerTwo' }
]

// send a password reset request
function resetPassword(body) {
  return request.execute(app)
    .post('/api/auth/reset-password')
    .send(body)
}

// send a log in request
function logIn(email, password) {
  return request.execute(app)
    .post('/api/auth/login')
    .send({ email, password })
}

describe('Password recovery', function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000)

  const originalJWTSecret = process.env.JWT_SECRET
  const originalJWTExpDays = process.env.JWT_EXP_DAYS
  const testEmails = []

  let user

  // valid password reset details to reuse across tests
  function validReset() {
    return {
      email: user.email,
      securityQuestions: securityQuestions.map((question) => ({ ...question })),
      newPassword,
      confirmPassword: newPassword
    }
  }

  // connect to separate test database before running tests
  before(async () => {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not set')
    }

    process.env.JWT_SECRET = randomUUID()
    process.env.JWT_EXP_DAYS = '60'

    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: 'bet_on_your_friends_test'
    })
    await User.init()
  })

  // create a new account before every test
  beforeEach(async () => {
    const email = `recovery-${randomUUID()}@example.com`
    testEmails.push(email)

    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send({
        name: 'Jane Doe',
        email,
        dateOfBirth: '1992-10-28', // PASPA, not a random birth date lol
        password: oldPassword,
        confirmPassword: oldPassword,
        securityQuestions
      })

    expect(res).to.have.status(201)
    user = res.body
  })

  // remove accounts created by each test
  afterEach(async () => {
    if (mongoose.connection.readyState === 1) {
      await User.deleteMany({ email: { $in: testEmails } })
    }
    testEmails.length = 0
  })

  // disconnect from database + restore JWT settings
  after(async () => {
    await mongoose.disconnect()

    if (originalJWTSecret === undefined) {
      delete process.env.JWT_SECRET
    } else {
      process.env.JWT_SECRET = originalJWTSecret
    }

    if (originalJWTExpDays === undefined) {
      delete process.env.JWT_EXP_DAYS
    } else {
      process.env.JWT_EXP_DAYS = originalJWTExpDays
    }
  })

  it('resets password when both security answers are correct', async () => {
    // arrange -> prepare valid password reset information
    const body = validReset()

    // act -> reset password + try logging in with both passwords
    const res = await resetPassword(body)
    const login = await logIn(user.email, newPassword)

    // assert -> new password works + old password is rejected
    expect(res).to.have.status(200)
    expect(login).to.have.status(200)
    expect(await logIn(user.email, oldPassword)).to.have.status(401)

    // make sure the same account was updated with a hashed password
    const saved = await User.findById(user.id).select('+password')
    expect(login.body.id).to.equal(user.id)
    expect(await bcrypt.compare(newPassword, saved.password)).to.equal(true)
    expect(saved.coinBalance).to.equal(1000)

    // previously issued JWT should no longer work
    const session = await request.execute(app)
      .get(`/api/users/${user.id}/groups`)
      .set('Authorization', `Bearer ${user.token}`)

    expect(session).to.have.status(401)
  })

  it('rejects incorrect security answers', async () => {
    // arrange -> one security answer is incorrect
    const body = validReset()
    body.securityQuestions[1].answer = 'IncorrectAnswer'

    // act -> try resetting password with incorrect answer
    const res = await resetPassword(body)

    // assert -> reset rejected + original password still works
    expect(res).to.have.status(401)
    expect(await logIn(user.email, oldPassword)).to.have.status(200)
  })

  it('rejects invalid new passwords', async () => {
    // arrange -> invalid password and mismatched passwords
    const invalidPasswords = [
      { newPassword: 'password', confirmPassword: 'password' },
      { newPassword, confirmPassword: 'DifferentPassword123' },
      { newPassword: oldPassword, confirmPassword: oldPassword }
    ]

    // act + assert -> each invalid password is rejected
    for (const passwords of invalidPasswords) {
      expect(await resetPassword({
        ...validReset(), ...passwords
      })).to.have.status(400)
    }
  })

  it('rejects unauthorized security question updates', async () => {
    // arrange -> prepare account credentials + security questions
    const path = `/api/users/${user.id}/security-questions`
    const body = { currentPassword: oldPassword, securityQuestions }

    // act -> try updating without a JWT or with an incorrect password
    const unauthorized = await request.execute(app).patch(path).send(body)
    const incorrect = await request.execute(app).patch(path)
      .set('Authorization', `Bearer ${user.token}`)
      .send({ ...body, currentPassword: 'WrongPassword123' })

    // assert -> both requests are rejected
    expect(unauthorized).to.have.status(401)
    expect(incorrect).to.have.status(401)
    expect(incorrect.body.error).to.equal('Your current password is incorrect.')
  })

  it('resets password using updated security answers', async () => {
    // arrange -> prepare new security answers
    const body = validReset()
    body.securityQuestions[0].answer = 'UpdatedAnswerOne'
    body.securityQuestions[1].answer = 'UpdatedAnswerTwo'

    // act -> update questions + try resetting with old and new answers
    const res = await request.execute(app)
      .patch(`/api/users/${user.id}/security-questions`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        currentPassword: oldPassword,
        securityQuestions: body.securityQuestions
      })

    // assert -> questions updated + only new answers work
    expect(res).to.have.status(200)
    expect(await resetPassword(validReset())).to.have.status(401)
    expect(await resetPassword(body)).to.have.status(200)
    expect(await logIn(user.email, newPassword)).to.have.status(200)
  })

  it('limits repeated password reset attempts', async () => {
    // arrange -> password reset with an incorrect answer
    const body = validReset()
    body.securityQuestions[0].answer = 'IncorrectAnswer'

    // act -> make five unsuccessful password reset attempts
    for (let i = 0; i < 5; i++) {
      expect(await resetPassword(body)).to.have.status(401)
    }

    // assert -> further attempts are blocked
    expect(await resetPassword(validReset())).to.have.status(429)
  })
})
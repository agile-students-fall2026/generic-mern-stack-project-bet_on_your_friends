import 'dotenv/config'
import { use, expect } from 'chai'
import { default as chaiHttp, request } from 'chai-http'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'crypto'
import app from '../app.js'
import User from '../models/User.js'

use(chaiHttp)

const testEmails = []

// valid account details to reuse across multiple test cases
// each test can change just one field to verify validation logic
function validAccount() {
  // unique identifier added as part of the email address because
  // other tests using jane@example.com can conflict (if email is just jane@example.com here). 
  // having a unique email ensures nothing goes wrong when testing
  const email = `jane-${randomUUID()}@example.com`
  testEmails.push(email)

  return {
    name: 'Jane Doe',
    email,
    dateOfBirth: '1992-10-28', // fun fact: The Professional and Amateur Sports Protection Act of 1992 (PASPA)
    // was signed into law by President George H. W. Bush on this date,
    // which made sports betting illegal on the federal level. 
    // 34 years later and we're building bet on your friends since the law was overturned in 2018
    password: 'Password123',
    confirmPassword: 'Password123',
    securityQuestions: [
      {
        questionId: 'first-pet',
        answer: 'PrivateAnswerOne'
      },
      {
        questionId: 'first-school',
        answer: 'PrivateAnswerTwo'
      }
    ]
  }
}

describe('POST /api/auth/signup', function () {
  // allow more time for requests to MongoDB Atlas
  this.timeout(60000)

  const originalJWTSecret = process.env.JWT_SECRET
  const originalJWTExpDays = process.env.JWT_EXP_DAYS

  // connect to separate test database before running tests
  before(async () => {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not set')
    }

    // temporary JWT secret for testing
    process.env.JWT_SECRET = randomUUID()
    process.env.JWT_EXP_DAYS = '60'

    // same MongoDB Atlas cluster but a separate database
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: 'bet_on_your_friends_test'
    })

    // ensure unique email index has been initialized
    await User.init()
  })

  // remove accounts created by each test -> ensures
  // one test doesn't affect another test
  afterEach(async () => {
    if (mongoose.connection.readyState === 1) {
      await User.deleteMany({
        email: { $in: testEmails }
      })
    }

    testEmails.length = 0
  })

  // disconnect from database after all tests are completed
  after(async () => {
    await mongoose.disconnect()

    // restore original JWT secret
    if (originalJWTSecret === undefined) {
      delete process.env.JWT_SECRET
    } else {
      process.env.JWT_SECRET = originalJWTSecret
    }

    // restore original JWT expiration
    if (originalJWTExpDays === undefined) {
      delete process.env.JWT_EXP_DAYS
    } else {
      process.env.JWT_EXP_DAYS = originalJWTExpDays
    }
  })

  it('creates a new account with 1000 coins', async () => {
    // arrange -> prepare valid account information
    const account = validAccount()

    // act -> send account details to back-end
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> user was created + received 1000 starting coins
    expect(res).to.have.status(201)
    expect(res.body).to.include({
      name: 'Jane Doe',
      email: account.email,
      coinBalance: 1000
    })

    // password must never be included in response
    expect(res.body).to.not.have.property('password')
    expect(res.body).to.not.have.property('confirmPassword')

    // make sure new account was saved to database
    const user = await User.findOne({
      email: account.email
    })

    expect(user).to.not.equal(null)
    expect(user.id).to.equal(res.body.id)
    expect(user.coinBalance).to.equal(1000)
    expect(user.dateOfBirth).to.equal(account.dateOfBirth)

    // password must not be returned by default when querying a user
    expect(user.password).to.equal(undefined)
  })

  it('rejects an email that already belongs to a user', async () => {
    // arrange -> create an account with an email that will already be registered
    const account = validAccount()

    const signup = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    expect(signup).to.have.status(201)

    // act -> try creating another account using same email
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send({
        ...account,
        email: account.email.toUpperCase()
      })

    // assert -> duplicate email rejected without saving another user
    expect(res).to.have.status(409)

    expect(await User.countDocuments({
      email: account.email
    })).to.equal(1)
  })

  it('rejects an invalid password', async () => {
    // arrange -> password does not contain an uppercase letter or number
    const account = validAccount()
    account.password = 'password'
    account.confirmPassword = 'password'

    // act -> try registering with invalid password
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> validation fails + no account is created
    expect(res).to.have.status(400)

    expect(await User.findOne({
      email: account.email
    })).to.equal(null)
  })

  it('rejects an invalid date of birth', async () => {
    // arrange -> February 30 is not a real calendar date
    const account = validAccount()
    account.dateOfBirth = '2000-02-30'

    // act -> try registering with an impossible date
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> invalid date rejected without creating another user
    expect(res).to.have.status(400)

    expect(await User.findOne({
      email: account.email
    })).to.equal(null)
  })

  it('stores the password as a hash', async () => {
    // arrange -> prepare valid account information
    const account = validAccount()

    // act -> send account details to back-end
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> account was created successfully
    expect(res).to.have.status(201)

    // explicitly retrieve password from the database for testing
    const user = await User.findOne({
      email: account.email
    }).select('+password')

    expect(user).to.not.equal(null)

    // password stored in database should not be the original password
    expect(user.password).to.not.equal(account.password)

    // make sure the hashed password matches the original password
    expect(
      await bcrypt.compare(account.password, user.password)
    ).to.equal(true)

    // password must never be included in response
    expect(res.body).to.not.have.property('password')
  })

  it('returns a valid JWT after creating an account', async () => {
    // arrange -> prepare valid account information
    const account = validAccount()

    // act -> send account details to back-end
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> account was created + JWT was returned
    expect(res).to.have.status(201)
    expect(res.body.token).to.be.a('string')

    // verify that the JWT belongs to the newly created user
    const token = jwt.verify(
      res.body.token,
      process.env.JWT_SECRET
    )

    expect(token.id).to.equal(res.body.id)

    // make sure JWT expires after the configured number of days
    expect(token.exp - token.iat).to.equal(
      Number(process.env.JWT_EXP_DAYS) * 24 * 60 * 60
    )

    // password must never be included in the JWT
    expect(token).to.not.have.property('password')
  })

  it('rejects passwords that do not match', async () => {
    // arrange -> password and confirmPassword are different
    const account = validAccount()
    account.confirmPassword = 'Hello123'

    // act -> try registering with passwords that don't match
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> validation fails + no account is created
    expect(res).to.have.status(400)

    expect(await User.findOne({
      email: account.email
    })).to.equal(null)
  })
  
  it('stores security question answers as hashes', async () => {
    // arrange -> prepare valid account information
    const account = validAccount()

    // act -> create account with security questions
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    const user = await User.findOne({
      email: account.email
    }).select('+securityQuestions')

    // assert -> account was created + both security questions were saved
    expect(res).to.have.status(201)
    expect(user.securityQuestions).to.have.lengthOf(2)

    // make sure each answer was hashed and matches the original answer
    for (let i = 0; i < 2; i++) {
      const saved = user.securityQuestions[i]
      const original = account.securityQuestions[i]

      expect(saved.questionId).to.equal(original.questionId)
      expect(saved.answerHash).to.not.equal(original.answer)
      expect(saved.answer).to.equal(undefined)

      expect(
        await bcrypt.compare(
          original.answer.toLowerCase(),
          saved.answerHash
        )
      ).to.equal(true)
    }

    // security questions must never be included in response
    expect(res.body).to.not.have.property('securityQuestions')

    // security questions must not be returned by default when querying a user
    const publicUser = await User.findById(user._id)

    expect(publicUser.securityQuestions).to.equal(undefined)
  })

  it('rejects registration without security questions', async () => {
    // arrange -> remove security questions from valid account
    const account = validAccount()
    delete account.securityQuestions

    // act -> try registering without security questions
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> validation fails + no account is created
    expect(res).to.have.status(400)

    expect(await User.findOne({
      email: account.email
    })).to.equal(null)
  })

  it('rejects duplicate security questions', async () => {
    // arrange -> both security questions are the same
    const account = validAccount()

    account.securityQuestions[1].questionId =
      account.securityQuestions[0].questionId

    // act -> try registering with duplicate security questions
    const res = await request.execute(app)
      .post('/api/auth/signup')
      .send(account)

    // assert -> duplicate questions rejected without creating an account
    expect(res).to.have.status(400)

    expect(await User.findOne({
      email: account.email
    })).to.equal(null)
  })
})
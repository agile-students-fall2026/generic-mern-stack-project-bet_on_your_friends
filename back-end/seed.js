#!/usr/bin/env node

// fills MongoDB with starting accounts and groups so the app has data to show
require('dotenv').config() // load environmental variables from .env

const { connectDB, disconnectDB } = require('./config/db')
const User = require('./models/User.js')
const Group = require('./models/Group.js')
const { seedUsers } = require('./data/users')
const { seedGroups } = require('./data/groups')

// every seeded account is at least 21 years old
const seedDateOfBirth = '2000-01-01'

async function seed() {
  await connectDB()

  // MongoDB id of each mock user id so groups can point to real accounts
  const userIds = {}

  for (const seedUser of seedUsers) {
    // reuse the account if it was already seeded, so running this again doesn't fail on the unique email
    let user = await User.findOne({ email: seedUser.email })

    if (!user) {
      // user model hashes password before saving
      user = await User.create({
        name: seedUser.name,
        email: seedUser.email,
        dateOfBirth: seedDateOfBirth,
        password: seedUser.password,
        coinBalance: seedUser.coinBalance
      })
    }

    userIds[seedUser.id] = user._id
  }

  for (const seedGroup of seedGroups) {
    // mock group id isn't a MongoDB id, so MongoDB makes a new one
    const { id, adminIds, memberIds, ...group } = seedGroup

    // reset the group by invite code, so running this again doesn't make a copy
    await Group.findOneAndUpdate(
      { inviteCode: group.inviteCode },
      {
        ...group,
        adminIds: adminIds.map((userId) => userIds[userId]),
        memberIds: memberIds.map((userId) => userIds[userId]),
        photoUrl: null,
        // predictions aren't saved in MongoDB yet, so no group has open predictions
        openPredictions: 0
      },
      { upsert: true, runValidators: true }
    )
  }

  console.log(`Seeded ${seedUsers.length} accounts and ${seedGroups.length} groups.`)
}

// seed the database and always disconnect
seed()
  .catch((err) => {
    console.error('Unable to seed the database:', err.name, err.message)
    process.exitCode = 1
  })
  .finally(disconnectDB)
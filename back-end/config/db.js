// mongoose for MongoDB data manipulation
const mongoose = require('mongoose')

// connect to the database
async function connectDB() {
  // make sure the database URI is set in the .env file
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set')
  }

  // wait for the connection to MongoDB
  await mongoose.connect(process.env.MONGODB_URI)

  console.log('Connected to MongoDB.')
}

// disconnect from the database
async function disconnectDB() {
  await mongoose.disconnect()
}

module.exports = { connectDB, disconnectDB }
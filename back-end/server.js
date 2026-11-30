#!/usr/bin/env node

require('dotenv').config() // load environmental variables from .env

const server = require("./app") // load up the web server
const { connectDB, disconnectDB } = require('./config/db')

const port = 3000 // the port to listen to for incoming requests

let listener
// connect to the database before starting the web server
async function start() {
  await connectDB()

  // call express's listen function to start listening to the port
  listener = server.listen(port, function () {
    console.log(`Server running on port: ${port}`)
  })
}

// a function to stop listening to the port
const close = async () => {
  listener.close()
  await disconnectDB()
}

// start the web server and handle any errors
start().catch(async (err) => {
  console.error('Unable to start the server:', err.name, err.message)
  await disconnectDB()
  process.exitCode = 1
})

module.exports = {
  close: close,
}
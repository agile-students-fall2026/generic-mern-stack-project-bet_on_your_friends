// import and instantiate express
const express = require('express') // CommonJS import style!
const mongoose = require('mongoose')
const app = express() // instantiate an Express object

// trust nginx reverse proxy when deployed through docker
if (process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1)
}

// routers that hold each group of api routes
const authRouter = require('./routes/auth')
const usersRouter = require('./routes/users')
const groupsRouter = require('./routes/groups')
const predictionsRouter = require('./routes/predictions')
const uploadsRouter = require('./routes/uploads')

// decode JSON-formatted incoming POST data so routes can read req.body
app.use(express.json())

// some starter logic just so that localhost can boot up for now
app.get('/', (req, res) => {
  res.send('hello world!')
})

// let Docker check if the API can reach MongoDB
app.get('/api/health', async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ status: 'unavailable' })
  }

  try {
    // make sure MongoDB responds to a request
    await mongoose.connection.db.admin().ping({ timeoutMS: 2000 })
    res.json({ status: 'ok' })
  } catch {
    res.status(503).json({ status: 'unavailable' })
  }
})

// log in, log out, and settings routes -> /api/auth/login, /api/auth/logout, and /api/users/:userId/
app.use('/api/auth', authRouter)
app.use('/api/users', usersRouter)

// group routes -> /api/groups, /api/groups/:groupId, and /api/groups/:groupId/members
app.use('/api/groups', groupsRouter)
app.use('/api', predictionsRouter)

// image upload and view routes -> /api/uploads and /api/uploads/:imageId
app.use('/api/uploads', uploadsRouter)

// export the express app we created to make it available to other modules
module.exports = app

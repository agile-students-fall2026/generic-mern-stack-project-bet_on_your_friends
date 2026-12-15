import 'dotenv/config'
import { expect, use } from 'chai'
import chaiHttp, { request } from 'chai-http'
import mongoose from 'mongoose'
import app from '../app.js'

use(chaiHttp)

describe('GET /api/health', function () {
  this.timeout(60000)

  it('returns 503 when MongoDB is disconnected', async function () {
    // arrange -> make sure MongoDB is disconnected
    await mongoose.disconnect()

    // act -> request the health endpoint
    const response = await request.execute(app).get('/api/health')

    // assert -> the API reports that it is unavailable
    expect(response).to.have.status(503)
    expect(response.body).to.deep.equal({ status: 'unavailable' })
  })

  it('returns 200 when MongoDB responds', async function () {
    try {
      // arrange -> connect to the separate test database
      await mongoose.connect(process.env.MONGODB_URI, {
        dbName: 'bet_on_your_friends_test'
      })

      // act -> request the health endpoint
      const response = await request.execute(app).get('/api/health')

      // assert -> the API reports that it is ready
      expect(response).to.have.status(200)
      expect(response.body).to.deep.equal({ status: 'ok' })
    } finally {
      await mongoose.disconnect()
    }
  })
})

const express = require('express')
const { randomUUID } = require('crypto')
const { body } = require('express-validator')
const { db, toPublicUser } = require('../data')
const mongoose = require('mongoose')
const Group = require('../models/Group.js')
const User = require('../models/User.js')
const Prediction = require('../models/Prediction.js')
const requireAuth = require('../middleware/requireAuth.js')
const validate = require('../middleware/validate.js')

const router = express.Router()

// find the account and check group membership
function getMockMemberData(req, res) {
  const prediction = db.predictions.find((item) => item.id === req.params.predictionId)
  if (req.params.predictionId && !prediction) {
    res.status(404).json({ error: 'Prediction not found.' })
    return null
  }

  const groupId = prediction ? prediction.groupId : req.params.groupId
  const group = db.groups.find((item) => item.id === groupId)
  if (!group) {
    res.status(404).json({ error: 'Group not found.' })
    return null
  }

  // use the mock account id sent by the front end
  const userId = req.body?.userId ?? req.query.userId
  const user = db.users.find((account) => account.id === userId)
  if (!user) {
    res.status(404).json({ error: 'This account does not exist.' })
    return null
  }
  if (!group.memberIds.includes(user.id)) {
    res.status(403).json({ error: 'You must belong to this group.' })
    return null
  }

  return { group, user, prediction }
}

function requestError(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

function sendError(res, action, error) {
  if (error.status) return res.status(error.status).json({ error: error.message })
  console.error(`Unable to ${action}:`, error.name, error.message)
  return res.status(500).json({ error: `Unable to ${action}. Please try again.` })
}

async function getMemberData(req, session = null) {
  const prediction = req.params.predictionId
    ? await Prediction.findOne({ id: req.params.predictionId }).session(session)
    : null
  if (req.params.predictionId && !prediction) {
    throw requestError('Prediction not found.', 404)
  }

  const groupId = prediction ? prediction.groupId : req.params.groupId
  const group = mongoose.isObjectIdOrHexString(groupId)
    ? await Group.findById(groupId).session(session)
    : null
  if (!group) throw requestError('Group not found.', 404)

  const user = session ? await User.findById(req.user._id).session(session) : req.user
  if (!user) throw requestError('This account does not exist.', 404)
  if (!group.isMember(user._id)) throw requestError('You must belong to this group.', 403)

  return { group, user, prediction }
}

// check the prediction form fields
function predictionError(values) {
  const { question, outcomes, deadline, stake } = values ?? {}
  if (typeof question !== 'string' || !question.trim()) return 'Enter a question.'
  if (question.length > 250) return 'Keep the question within 250 characters.'
  if (!Array.isArray(outcomes) || outcomes.length < 2 || outcomes.length > 5 ||
      outcomes.some((outcome) => typeof outcome !== 'string' || !outcome.trim())) {
    return 'Enter between two and five outcomes.'
  }
  if (outcomes.some((outcome) => outcome.length > 250)) return 'Keep each outcome within 250 characters.'
  // trim spaces and ignore case when checking for duplicate outcomes
  const cleanOutcomes = outcomes.map((outcome) => outcome.trim().toLowerCase())
  if (new Set(cleanOutcomes).size !== cleanOutcomes.length) return 'Each outcome must be different.'
  // cap the stake at the 1,000 coins given to new accounts
  if (!Number.isSafeInteger(stake) || stake < 1 || stake > 1000) return 'Enter a whole number of coins from 1 to 1,000.'

  // reject invalid dates and deadlines outside the next year
  const chosenDeadline = new Date(deadline)
  const latestDeadline = new Date()
  latestDeadline.setFullYear(latestDeadline.getFullYear() + 1)
  if (typeof deadline !== 'string' || !deadline || Number.isNaN(chosenDeadline.getTime()) ||
      chosenDeadline <= new Date() || chosenDeadline > latestDeadline) {
    return 'Choose a future deadline within the next year.'
  }
  return ''
}

// only the creator can change a prediction before bets are placed
function editError(prediction, user) {
  if (prediction.creatorId !== user.id) return 'Only the creator can change this prediction.'
  if (prediction.result) return 'Resolved predictions cannot be changed.'
  if (prediction.bets.length > 0) return 'This prediction cannot be changed after someone bets.'
  return ''
}

const predictionValidation = body().custom((values) => {
  const error = predictionError(values)
  if (error) throw new Error(error)
  return true
})

async function updateCount(group, session) {
  group.openPredictions = await Prediction.countDocuments({
    groupId: group.id, result: null, deadline: { $gt: new Date() }
  }).session(session)
  const result = await Group.updateOne(
    { _id: group._id }, { $set: { openPredictions: group.openPredictions } }, { session }
  )
  if (!result.matchedCount) throw requestError('Group not found.', 404)
}

// count unresolved predictions whose deadlines have not passed
function updateMockCount(group) {
  group.openPredictions = db.predictions.filter((prediction) =>
    prediction.groupId === group.id && !prediction.result && new Date(prediction.deadline) > new Date()
  ).length
}

// include the current deadline status
function publicPrediction(prediction) {
  return { ...prediction, bettingClosed: new Date(prediction.deadline) <= new Date() }
}

router.get('/groups/:groupId/predictions', requireAuth, async (req, res) => {
  try {
    const data = await mongoose.connection.transaction(async (session) => {
      const { group, user } = await getMemberData(req, session)
      const predictions = await Prediction.find({ groupId: group.id }).session(session)
      const userIds = [...group.memberIds]
      for (const prediction of predictions) {
        userIds.push(prediction.creatorId, ...prediction.bets.map((bet) => bet.userId))
      }
      const users = await User.find({
        _id: { $in: userIds.filter((id) => mongoose.isObjectIdOrHexString(id)) }
      }).select('name displayName photoUrl coinBalance').session(session)
      await updateCount(group, session)
      return {
        group: group.toPublicGroup(), currentUserId: user.id,
        users: users.map((person) => ({
          id: person.id,
          name: person.name,
          displayName: person.displayName,
          photoUrl: person.photoUrl,
          coinBalance: person.coinBalance
        })),
        predictions: predictions.map((prediction) => prediction.toPublicPrediction())
      }
    })
    res.json(data)
  } catch (error) {
    return sendError(res, 'load predictions', error)
  }
})

router.get('/predictions/:predictionId', requireAuth, async (req, res) => {
  try {
    const { prediction } = await getMemberData(req)
    res.json(prediction.toPublicPrediction())
  } catch (error) {
    return sendError(res, 'load prediction', error)
  }
})

// post a comment on a prediction
router.post('/predictions/:predictionId/comments', requireAuth, async (req, res) => {
  try {
    const prediction = await Prediction.findOne({ id: req.params.predictionId }).select('groupId')
    if (!prediction) {
      return res.status(404).json({ error: 'Prediction not found.' })
    }

    const group = mongoose.isObjectIdOrHexString(prediction.groupId)
      ? await Group.findById(prediction.groupId)
      : null
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' })
    }

    if (!group.isMember(req.user._id)) {
      return res.status(403).json({ error: 'You must belong to this group.' })
    }

    const { text } = req.body ?? {}
    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({
        error: 'Write at least one character before sending.'
      })
    }

    if (text.length > 500) {
      return res.status(400).json({
        error: 'Keep your comment within 500 characters.'
      })
    }

    // Use the signed-in user as the author and append the comment in MongoDB.
    const comment = {
      id: randomUUID(),
      userId: req.user.id,
      text: text.trim(),
      createdAt: new Date().toISOString()
    }

    const result = await Prediction.updateOne(
      { _id: prediction._id },
      { $push: { comments: comment } },
      { runValidators: true }
    )

    if (result.matchedCount === 0) {
      return res.status(404).json({ error: 'Prediction not found.' })
    }

    res.status(201).json(comment)
  } catch (err) {
    console.error('Unable to post comment:', err.name, err.message)
    return res.status(500).json({ error: 'Unable to post comment. Please try again.' })
  }
})

router.post('/groups/:groupId/predictions', requireAuth, predictionValidation, validate, async (req, res) => {
  try {
    const result = await mongoose.connection.transaction(async (session) => {
      const { group, user } = await getMemberData(req, session)
      const { question, outcomes, deadline, stake } = req.body
      const prediction = new Prediction({
        groupId: group.id, creatorId: user.id,
        question: question.trim(), outcomes: outcomes.map((outcome) => outcome.trim()),
        deadline, stake
      })
      await prediction.save({ session })
      await updateCount(group, session)
      return prediction.toPublicPrediction()
    })
    res.status(201).json(result)
  } catch (error) {
    return sendError(res, 'create prediction', error)
  }
})

router.post('/predictions/:predictionId', requireAuth, predictionValidation, validate, async (req, res) => {
  try {
    const result = await mongoose.connection.transaction(async (session) => {
      const { group, user, prediction } = await getMemberData(req, session)
      const error = editError(prediction, user)
      if (error) throw requestError(error, 403)
      const { question, outcomes, deadline, stake } = req.body
      prediction.question = question.trim()
      prediction.outcomes = outcomes.map((outcome) => outcome.trim())
      prediction.deadline = deadline
      prediction.stake = stake
      await prediction.save({ session })
      await updateCount(group, session)
      return prediction.toPublicPrediction()
    })
    res.json(result)
  } catch (error) {
    return sendError(res, 'edit prediction', error)
  }
})

router.delete('/predictions/:predictionId', requireAuth, async (req, res) => {
  try {
    await mongoose.connection.transaction(async (session) => {
      const { group, user, prediction } = await getMemberData(req, session)
      const error = editError(prediction, user)
      if (error) throw requestError(error, 403)
      await Prediction.deleteOne({ _id: prediction._id }, { session })
      await updateCount(group, session)
    })
    res.json({ message: 'Prediction deleted.' })
  } catch (error) {
    return sendError(res, 'delete prediction', error)
  }
})

// resolve a prediction and update balances
router.post('/predictions/:predictionId/resolve', (req, res) => {
  const data = getMockMemberData(req, res)
  if (!data) return
  const { prediction, user } = data
  const { outcome } = req.body ?? {}
  if (prediction.creatorId !== user.id) {
    return res.status(403).json({ error: 'Only the creator can resolve this prediction.' })
  }
  if (prediction.result) return res.status(400).json({ error: 'This prediction has already been resolved.' })
  if (!prediction.outcomes.includes(outcome)) return res.status(400).json({ error: 'Choose the final outcome.' })

  let pool = 0
  let winningPool = 0
  for (const bet of prediction.bets) {
    pool += bet.amount
    if (bet.outcome === outcome) winningPool += bet.amount
  }
  // refund bets if nobody chose the final outcome
  if (winningPool === 0) {
    for (const bet of prediction.bets) {
      db.users.find((person) => person.id === bet.userId).coinBalance += bet.amount
      bet.payout = bet.amount
    }
    prediction.refunded = pool > 0
  } else {
    const winners = prediction.bets.filter((bet) => bet.outcome === outcome)
    let remaining = pool
    winners.forEach((bet, index) => {
      let payout = Math.floor(pool * bet.amount / winningPool)
      // give the last winner any coins left from rounding
      if (index === winners.length - 1) payout = remaining
      db.users.find((person) => person.id === bet.userId).coinBalance += payout
      bet.payout = payout
      remaining -= payout
    })
  }
  for (const bet of prediction.bets) {
    if (bet.payout === undefined) bet.payout = 0
  }
  prediction.result = outcome
  updateMockCount(data.group)
  res.json({ prediction: publicPrediction(prediction), user: toPublicUser(user) })
})

// place a bet
router.post('/predictions/:predictionId/bets', (req, res) => {
  const data = getMockMemberData(req, res)
  if (!data) return
  const { prediction, user } = data
  const { outcome, amount } = req.body ?? {}
  if (prediction.result || new Date(prediction.deadline) <= new Date()) {
    return res.status(400).json({ error: 'Betting is closed.' })
  }
  if (prediction.creatorId === user.id) {
    return res.status(403).json({ error: 'You cannot bet on your own prediction.' })
  }
  if (prediction.bets.some((bet) => bet.userId === user.id)) {
    return res.status(400).json({ error: 'You can only bet once on each prediction.' })
  }
  if (!prediction.outcomes.includes(outcome)) {
    return res.status(400).json({ error: 'Choose an outcome.' })
  }
  if (!Number.isSafeInteger(amount) || amount < 1) {
    return res.status(400).json({ error: 'Bet at least one whole coin.' })
  }
  if (amount !== prediction.stake) {
    return res.status(400).json({ error: `This prediction requires a bet of ${prediction.stake} coins.` })
  }
  if (amount > user.coinBalance) {
    return res.status(400).json({ error: 'You do not have enough coins.' })
  }
  // deduct coins after all checks pass
  user.coinBalance -= amount
  prediction.bets.push({ userId: user.id, outcome, amount, placedAt: new Date().toISOString() })
  res.json({ prediction: publicPrediction(prediction), user: toPublicUser(user) })
})

module.exports = router

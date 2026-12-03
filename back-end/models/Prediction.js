const mongoose = require('mongoose')
const { randomUUID } = require('crypto')

const betSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  outcome: { type: String, required: true, trim: true, maxlength: 250 },
  amount: { type: Number, required: true, min: 1, max: 1000, validate: Number.isSafeInteger },
  placedAt: { type: Date, required: true, default: Date.now },
  payout: { type: Number, min: 0, validate: Number.isSafeInteger }
}, { _id: false })

const commentSchema = new mongoose.Schema({
  id: { type: String, required: true, default: randomUUID },
  userId: { type: String, required: true },
  text: { type: String, required: true, trim: true, maxlength: 500 },
  createdAt: { type: Date, required: true, default: Date.now }
}, { _id: false })

const predictionSchema = new mongoose.Schema({
  id: { type: String, required: true, default: randomUUID, unique: true },
  groupId: { type: String, required: true, trim: true },
  creatorId: { type: String, required: true, trim: true },
  question: { type: String, required: true, trim: true, maxlength: 250 },
  outcomes: {
    type: [{ type: String, required: true, trim: true, maxlength: 250 }],
    validate: {
      validator: function (outcomes) {
        if (!Array.isArray(outcomes) || outcomes.length < 2 || outcomes.length > 5) return false
        const choices = outcomes.map((outcome) => outcome.toLowerCase())
        return new Set(choices).size === choices.length
      },
      message: 'Enter between two and five different outcomes.'
    }
  },
  deadline: { type: Date, required: true },
  stake: { type: Number, required: true, min: 1, max: 1000, validate: Number.isSafeInteger },
  bets: [betSchema],
  comments: [commentSchema],
  result: {
    type: String,
    default: null,
    validate: {
      validator: function (result) {
        return result === null || this.outcomes.includes(result)
      },
      message: 'Choose one of the prediction outcomes.'
    }
  },
  refunded: { type: Boolean, default: false }
})

module.exports = mongoose.model('Prediction', predictionSchema)

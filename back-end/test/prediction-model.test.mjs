import { expect } from 'chai'
import Prediction from '../models/Prediction.js'

function validPrediction() {
  return {
    groupId: 'g1',
    creatorId: 'u1',
    question: 'Will our team finish on Friday?',
    outcomes: ['Yes', 'No'],
    deadline: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    stake: 25
  }
}

describe('Prediction model', () => {
  it('accepts a prediction with the current app fields', async () => {
    const prediction = new Prediction(validPrediction())
    await prediction.validate()
    expect(prediction.id).to.be.a('string').and.not.equal('')
    expect(prediction.bets).to.have.length(0)
    expect(prediction.comments).to.have.length(0)
    expect(prediction.result).to.equal(null)
  })

  it('keeps the existing prediction, bet, and comment data', async () => {
    const prediction = new Prediction({
      ...validPrediction(),
      id: 'p1',
      bets: [{ userId: 'u2', outcome: 'Yes', amount: 25, placedAt: '2026-01-01T12:00:00.000Z', payout: 50 }],
      comments: [{ id: 'c1', userId: 'u2', text: 'Good luck!', createdAt: '2026-01-01T12:00:00.000Z' }],
      result: 'Yes'
    })
    await prediction.validate()
    const saved = JSON.parse(JSON.stringify(prediction))
    expect(saved).to.include({ id: 'p1', groupId: 'g1', creatorId: 'u1', result: 'Yes' })
    expect(saved.bets[0]).to.deep.equal({ userId: 'u2', outcome: 'Yes', amount: 25, placedAt: '2026-01-01T12:00:00.000Z', payout: 50 })
    expect(saved.comments[0]).to.deep.equal({ id: 'c1', userId: 'u2', text: 'Good luck!', createdAt: '2026-01-01T12:00:00.000Z' })
  })

  it('accepts the existing field limits and trims spaces', async () => {
    const prediction = new Prediction({
      ...validPrediction(), question: 'a'.repeat(250), stake: 1000,
      outcomes: ['a'.repeat(250), ' No ', 'Maybe', 'Later', 'Never']
    })
    await prediction.validate()
    expect(prediction.outcomes[1]).to.equal('No')
    const minimum = new Prediction({ ...validPrediction(), question: ' Question ', stake: 1 })
    await minimum.validate()
    expect(minimum.question).to.equal('Question')
  })

  it('rejects missing fields, invalid choices, stakes, and dates', async () => {
    const invalid = [
      { groupId: '' }, { creatorId: '' }, { question: ' ' },
      { question: 'a'.repeat(251) }, { outcomes: [] }, { outcomes: null },
      { outcomes: ['Yes'] }, { outcomes: ['1', '2', '3', '4', '5', '6'] },
      { outcomes: ['Yes', ' yes '] }, { outcomes: ['Yes', ' '] },
      { outcomes: ['a'.repeat(251), 'No'] }, { stake: 0 }, { stake: 1.5 },
      { stake: 1001 }, { deadline: 'not a date' }, { deadline: null }
    ]
    for (const fields of invalid) {
      const prediction = new Prediction({ ...validPrediction(), ...fields })
      const error = await prediction.validate().catch((error) => error)
      expect(error, JSON.stringify(fields)).to.have.property('name', 'ValidationError')
    }
  })

  it('allows past deadlines when recording results and refunds', async () => {
    const prediction = new Prediction({ ...validPrediction(), deadline: new Date(0), result: 'No', refunded: true })
    await prediction.validate()
    expect(prediction.result).to.equal('No')
    expect(prediction.refunded).to.equal(true)
  })

  it('rejects a result outside the choices', async () => {
    const prediction = new Prediction({ ...validPrediction(), result: 'Maybe' })
    const error = await prediction.validate().catch((error) => error)
    expect(error.errors).to.have.property('result')
  })

  it('rejects invalid bet amounts and payouts', async () => {
    for (const fields of [{ amount: 0 }, { amount: 1.5 }, { amount: 1001 }, { payout: -1 }, { payout: 0.5 }]) {
      const prediction = new Prediction({
        ...validPrediction(), bets: [{ userId: 'u2', outcome: 'Yes', amount: 25, ...fields }]
      })
      const error = await prediction.validate().catch((error) => error)
      expect(error, JSON.stringify(fields)).to.have.property('name', 'ValidationError')
    }
  })
})

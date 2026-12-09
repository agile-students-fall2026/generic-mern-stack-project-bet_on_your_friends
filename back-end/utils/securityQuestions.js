const bcrypt = require('bcryptjs')
const { rateLimit } = require('express-rate-limit')

// security questions available on the front-end
const questionIds = [
  'first-pet',
  'first-school',
  'childhood-nickname',
  'favorite-childhood-book'
]

// normalize answers so capitalization and spaces don't affect verification
function normalizeAnswer(answer) {
  return answer.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
}

// ensure two different security questions have valid answers
function validSecurityQuestions(questions) {
  if (!Array.isArray(questions) || questions.length !== 2) {
    return false
  }

  if (!questions.every((question) =>
    question &&
    questionIds.includes(question.questionId) &&
    typeof question.answer === 'string' &&
    question.answer.length <= 256
  )) {
    return false
  }

  // both questions must be different
  if (questions[0].questionId === questions[1].questionId) {
    return false
  }

  const answers = questions.map((question) =>
    normalizeAnswer(question.answer)
  )

  // both answers must also be different
  return answers[0] !== answers[1] && answers.every((answer) =>
    answer.length >= 3 &&
    answer.length <= 64 &&
    !bcrypt.truncates(answer)
  )
}

// hash answers before storing them in MongoDB
async function hashSecurityQuestions(questions) {
  return Promise.all(
    questions.map(async (question) => ({
      questionId: question.questionId,
      answerHash: await bcrypt.hash(normalizeAnswer(question.answer), 10)
    }))
  )
}

// dummy hash so unknown accounts also perform bcrypt comparisons
const dummyHash = bcrypt.hashSync('unused-security-answer', 10)

// verify both answers without trusting their order
async function verifySecurityQuestions(storedQuestions, questions) {
  const stored = storedQuestions ?? []

  const matches = await Promise.all(
    questions.map(async (question) => {
      const saved = stored.find(
        (item) => item.questionId === question.questionId
      )

      const matchesHash = await bcrypt.compare(
        normalizeAnswer(question.answer),
        saved?.answerHash || dummyHash
      )

      return Boolean(saved && matchesHash)
    })
  )

  return stored.length === 2 && matches.every(Boolean)
}

// limit reset attempts by IP address
const resetIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes just for good measure
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many attempts. Please try again in 15 minutes.'
  }
})

// also limit attempts against a particular email address
const resetAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes just for good measure
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.body.email.trim().toLowerCase(),
  message: {
    error: 'Too many attempts. Please try again in 15 minutes.'
  }
})

// limit attempts to configure security questions
const securitySettingsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes also for good measure
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: {
    error: 'Too many attempts. Please try again in 15 minutes.'
  }
})

module.exports = {
  questionIds,
  validSecurityQuestions,
  hashSecurityQuestions,
  verifySecurityQuestions,
  resetIpLimiter,
  resetAccountLimiter,
  securitySettingsLimiter
}
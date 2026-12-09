// available security questions
export const securityQuestionOptions = [
  {
    id: 'first-pet',
    label: 'What was the name of your first pet?'
  },
  {
    id: 'first-school',
    label: 'What was the name of your first school?'
  },
  {
    id: 'childhood-nickname',
    label: 'What was your childhood nickname?'
  },
  {
    id: 'favorite-childhood-book',
    label: 'What was your favorite childhood book?'
  }
]

// initial state for both security questions
export function emptySecurityQuestions() {
  return [
    { questionId: '', answer: '' },
    { questionId: '', answer: '' }
  ]
}

// same answer normalization as the back-end
function normalizeAnswer(answer) {
  return answer.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
}

// check both security questions and answers
export function validSecurityQuestions(questions) {
  const [first, second] = questions

  const validQuestions =
    securityQuestionOptions.some(
      (question) => question.id === first.questionId
    ) &&
    securityQuestionOptions.some(
      (question) => question.id === second.questionId
    ) &&
    first.questionId !== second.questionId

  const answers = questions.map(
    (question) => normalizeAnswer(question.answer)
  )

  const validAnswers =
    answers[0] !== answers[1] &&
    questions.every((question) => question.answer.length <= 256) &&
    answers.every((answer) =>
      answer.length >= 3 &&
      answer.length <= 64 &&
      new TextEncoder().encode(answer).length <= 72
    )

  return validQuestions && validAnswers
}
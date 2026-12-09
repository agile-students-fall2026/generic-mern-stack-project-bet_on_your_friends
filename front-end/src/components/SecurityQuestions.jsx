import { securityQuestionOptions } from '../services/securityQuestions'

const inputStyle =
  'mt-2 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-nyu-violet'

function SecurityQuestions({
  questions,
  setQuestions,
  settingUp = false
}) {
  // update the selected question or answer
  function updateQuestion(index, field, value) {
    setQuestions((previous) =>
      previous.map((question, questionIndex) =>
        questionIndex === index
          ? { ...question, [field]: value }
          : question
      )
    )
  }

  return (
    <fieldset className="space-y-5">
      <legend className="font-semibold">
        Security Questions
      </legend>

      <p className="text-sm text-gray-500">
        {settingUp
          ? 'Choose two different questions to recover your account if you forget your password.'
          : 'Select the two security questions you originally chose and enter your answers.'}
      </p>

      {questions.map((question, index) => (
        <div key={index} className="space-y-3">
          <label className="block font-medium">
            Security Question {index + 1}

            <select
              required
              className={`${inputStyle} bg-white`}
              value={question.questionId}
              onChange={(event) =>
                updateQuestion(
                  index,
                  'questionId',
                  event.target.value
                )
              }
            >
              <option value="">Select a question</option>

              {securityQuestionOptions.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  disabled={
                    questions[1 - index].questionId === option.id
                  }
                >
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block font-medium">
            Answer {index + 1}

            <input
              type="text"
              placeholder="Enter your answer"
              autoComplete="off"
              required
              maxLength={256}
              className={inputStyle}
              value={question.answer}
              onChange={(event) =>
                updateQuestion(
                  index,
                  'answer',
                  event.target.value
                )
              }
            />
          </label>
        </div>
      ))}
    {settingUp}
    </fieldset>
  )
}

export default SecurityQuestions
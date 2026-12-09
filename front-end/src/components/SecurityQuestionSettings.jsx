import { useState } from 'react'
import { useAuth } from '../context/auth'
import { apiRequest } from '../services/api'
import SecurityQuestions from './SecurityQuestions'
import {
  emptySecurityQuestions,
  validSecurityQuestions
} from '../services/securityQuestions'

const inputStyle =
  'mt-2 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-nyu-violet'

function SecurityQuestionSettings() {
  const { user } = useAuth()

  const [currentPassword, setCurrentPassword] = useState('')
  const [securityQuestions, setSecurityQuestions] =
    useState(emptySecurityQuestions)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const formValid =
    currentPassword !== '' &&
    validSecurityQuestions(securityQuestions) &&
    !saving

  async function handleSubmit(event) {
    event.preventDefault()

    if (!formValid) return

    setError('')
    setMessage('')
    setSaving(true)

    try {
      // verify current password before saving new security questions
      const result = await apiRequest(
        `/api/users/${user.id}/security-questions`,
        {
          method: 'PATCH',
          body: {
            currentPassword,
            securityQuestions
          }
        }
      )

      // don't keep passwords or answers on the screen
      setCurrentPassword('')
      setSecurityQuestions(emptySecurityQuestions())
      setMessage(result.message)
    } catch (problem) {
      setError(problem.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 space-y-5 rounded-xl border border-gray-200 bg-white p-4"
    >
      <h2 className="text-lg font-semibold">
        Account Recovery
      </h2>

      <p className="text-sm text-gray-500">
        Configure or change the security questions used to
        recover your account if you forget your password.
      </p>

      <label className="block font-medium">
        Current Password

        <input
          type="password"
          placeholder="Enter your current password"
          autoComplete="current-password"
          required
          className={inputStyle}
          value={currentPassword}
          onChange={(event) =>
            setCurrentPassword(event.target.value)
          }
        />
      </label>

      <SecurityQuestions
        questions={securityQuestions}
        setQuestions={setSecurityQuestions}
        settingUp
      />

      {error && (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}

      {message && (
        <p className="text-sm text-green-700" role="status">
          {message}
        </p>
      )}

      <button
        type="submit"
        disabled={!formValid}
        className="w-full rounded-lg bg-nyu-violet p-3 font-semibold text-white hover:bg-nyu-ultraviolet disabled:cursor-not-allowed disabled:bg-gray-300"
      >
        {saving ? 'Saving...' : 'Save Security Questions'}
      </button>
    </form>
  )
}

export default SecurityQuestionSettings
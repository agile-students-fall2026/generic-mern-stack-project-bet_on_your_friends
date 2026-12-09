import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiRequest } from '../services/api'
import { useAuth } from '../context/auth'
import SecurityQuestions from '../components/SecurityQuestions'
import {
  emptySecurityQuestions,
  validSecurityQuestions
} from '../services/securityQuestions'

const inputStyle =
  'mt-2 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-nyu-violet'

function ForgotPassword() {
  const navigate = useNavigate()
  const { logOut } = useAuth()

  // password reset form
  const [email, setEmail] = useState('')
  const [securityQuestions, setSecurityQuestions] =
    useState(emptySecurityQuestions)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // display errors and prevent multiple submissions
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const emailValid =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  // same password requirements as Create Account
  const passwordValid =
    newPassword.length >= 8 &&
    newPassword.length <= 64 &&
    /[A-Z]/.test(newPassword) &&
    /[a-z]/.test(newPassword) &&
    /[0-9]/.test(newPassword) &&
    new TextEncoder().encode(newPassword).length <= 72

  const passwordsMatch =
    confirmPassword !== '' &&
    newPassword === confirmPassword

  const formValid =
    emailValid &&
    validSecurityQuestions(securityQuestions) &&
    passwordValid &&
    passwordsMatch &&
    !submitting

  // runs when the user submits the form
  async function handleSubmit(event) {
    event.preventDefault()

    if (!formValid) return

    setError('')
    setSubmitting(true)

    try {
      // back-end verifies both answers before resetting password
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: {
          email,
          securityQuestions,
          newPassword,
          confirmPassword
        }
      })

      // remove any JWT saved in this browser
      logOut()

      // user must log in with their new password
      navigate('/login', {
        replace: true,
        state: { passwordReset: true }
      })
    } catch (problem) {
      setError(problem.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#f8f5fb] px-4 py-8">
      <div className="mx-auto max-w-md px-4 py-6">

        <p className="font-semibold text-nyu-violet">
          Bet on Your Friends
        </p>

        <h1 className="mt-6 text-3xl font-bold text-nyu-violet">
          Forgot Password?
        </h1>

        <p className="mt-2 text-gray-500">
          Enter your registered email address and answer your
          security questions to reset your password.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">

          {/* email */}
          <label className="block font-medium">
            Email

            <input
              type="email"
              placeholder="jane.doe@example.com"
              autoComplete="email"
              required
              className={inputStyle}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
                setError('')
              }}
            />

            {email && !emailValid && (
              <span
                className="mt-1 block text-sm text-red-600"
                role="alert"
              >
                Please enter a valid email address.
              </span>
            )}
          </label>

          {/* security questions */}
          <SecurityQuestions
            questions={securityQuestions}
            setQuestions={setSecurityQuestions}
          />

          {/* new password */}
          <label className="block font-medium">
            New Password

            <input
              type="password"
              placeholder="Enter your new password"
              autoComplete="new-password"
              required
              className={inputStyle}
              value={newPassword}
              onChange={(event) =>
                setNewPassword(event.target.value)
              }
            />

            <p className="mt-1 text-xs text-gray-500">
              Between 8-64 characters, one uppercase,
              one lowercase, and one number.
            </p>

            {newPassword && !passwordValid && (
              <p className="mt-1 text-sm text-red-600">
                Password does not meet the requirements.
              </p>
            )}
          </label>

          {/* confirm new password */}
          <label className="block font-medium">
            Confirm New Password

            <input
              type="password"
              placeholder="Confirm your new password"
              autoComplete="new-password"
              required
              className={inputStyle}
              value={confirmPassword}
              onChange={(event) =>
                setConfirmPassword(event.target.value)
              }
            />

            {confirmPassword && !passwordsMatch && (
              <p className="mt-1 text-sm text-red-600">
                Passwords do not match.
              </p>
            )}
          </label>

          {/* back-end errors */}
          {error && (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!formValid}
            className="w-full rounded-lg bg-nyu-violet p-3 font-semibold text-white hover:bg-nyu-ultraviolet disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {submitting ? 'Resetting Password...' : 'Reset Password'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm">
          Remember your password?{' '}
          <Link
            to="/login"
            className="font-semibold text-nyu-violet"
          >
            Log In
          </Link>
        </p>
      </div>
    </main>
  )
}

export default ForgotPassword
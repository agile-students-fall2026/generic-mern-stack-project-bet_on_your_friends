import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/auth'
import { apiRequest } from '../services/api'

// form input stlying -> rounded boxes
const inputStyle =
  'mt-2 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-nyu-violet'

function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logIn } = useAuth()

  // log in form
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  // log in and display error form
  const [loginError, setLoginError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // back to page, else my groups
  const redirectTo = location.state?.from || '/groups'

  // check for valid email format
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  // check for valid form submission
  const formValid = emailValid && password !== '' && !submitting

  // runs upon form submission
  async function handleSubmit(event) {
    event.preventDefault()

    if (!formValid) return

    setLoginError('')
    setSubmitting(true)

    try {
      // check the email and password with the back-end
      const loggedInUser = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email, password }
      })
      logIn(loggedInUser)
      navigate(redirectTo, { replace: true })
    } catch (error) {
      setLoginError(error.message)
      setSubmitting(false)
    }
  }

  // skip log in page for logged-in user
  if (user) {
    return <Navigate to={redirectTo} replace />
  }

  return (
    <main className="min-h-screen bg-[#f8f5fb] px-4 py-8">
      <div className="mx-auto max-w-md px-4 py-6">

        {/* app name, title, and welcome message */}
        <p className="font-semibold text-nyu-violet">Bet on Your Friends</p>

        <h1 className="mt-6 text-3xl font-bold text-nyu-violet">
          Log In
        </h1>

        {location.state?.passwordReset && (
          <p
            className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-700"
            role="status"
          >
          Password reset successfully. Log in using your new password.
        </p>
      )}

        <p className="mt-2 text-gray-500">
          Welcome back! Your groups are waiting.
        </p>

        {/* email and password log in */}
        <form onSubmit={handleSubmit} className="mt-6 space-y-5">

          <label className="block font-medium">
            Email
            <input
              type="email"
              placeholder="jane.doe@example.com"
              autoComplete="email"
              required
              className={inputStyle}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setLoginError('')
              }}
            />

            {/* show email error once typing begins */}
            {email && !emailValid && (
              <span className="mt-1 block text-sm text-red-600" role="alert">
                Please enter a valid email address.
              </span>
            )}
          </label>

          <label className="block font-medium">
            Password
            <input
              type="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              required
              className={inputStyle}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setLoginError('')
              }}
            />
          </label>

          <p className="text-right text-sm">
            <Link
            to="/forgot-password"
            className="font-semibold text-nyu-violet"
            >
              Forgot Password?
            </Link>
          </p>

          {loginError && (
            <p className="text-sm text-red-600" role="alert">
              {loginError}
            </p>
          )}

          <button
            type="submit"
            disabled={!formValid}
            className="w-full rounded-lg bg-nyu-violet p-3 font-semibold text-white hover:bg-nyu-ultraviolet disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {submitting ? 'Logging in...' : 'Log In'}
          </button>
        </form>

        {/* signup link for new users */}
        <p className="mt-6 text-center text-sm">
          Don't have an account?{' '}
          <Link to="/signup" className="font-semibold text-nyu-violet">
            Create one
          </Link>
        </p>

        {/* link back to home */}
        <p className="mt-6 text-center text-sm">
          <Link to="/" className="font-semibold text-nyu-violet">
            Back to Home
          </Link>
        </p>
      </div>
    </main>
  )
}

export default Login

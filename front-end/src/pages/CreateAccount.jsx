import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/auth'
import { apiRequest } from '../services/api'
import SecurityQuestions from '../components/SecurityQuestions'
import {
  emptySecurityQuestions,
  validSecurityQuestions
} from '../services/securityQuestions'

// form input stlying -> rounded boxes
const inputStyle =
  'mt-2 w-full rounded-lg border border-gray-300 p-3 outline-none focus:border-nyu-violet'

// check whether the user is at least 21 years old or not
function isOldEnough(dateOfBirth) {

  const [year, month, day] = dateOfBirth.split('-').map(Number)
  const birthDate = new Date(dateOfBirth + 'T00:00:00')
  const today = new Date()

  // check for valid date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    return false
  }

  // prevent user from inputting a non-date date of birth or a date in the future
  // e.g. putting in "hello world" or 11/01/3005 as your DOB will not go through
  if (
    Number.isNaN(birthDate.getTime()) || // isNaN = is not a number
    birthDate.getFullYear() !== year ||
    birthDate.getMonth() + 1 !== month ||
    birthDate.getDate() !== day ||
    birthDate > today
  ) {
    return false
  }

  let age = today.getFullYear() - year

  // subtract one if the user has not had their birthday this year 
  // e.g. if today is 11/01/2026 and user puts DOB as 11/02/2009, 
  // their age will be 16, even though they'd be turning 17 the following day
  if (
    today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day)
  ) {
    age--
  }

  return age >= 21
}

function CreateAccount() {
  const navigate = useNavigate()
  const { logIn } = useAuth()

  // state variables for each form field
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [dateOfBirth, setDateOfBirth] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [emailError, setEmailError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [securityQuestions, setSecurityQuestions] = useState(emptySecurityQuestions)


  // name must be 3-30 characters, not counting spaces
  const nameMinValid = name.replace(/\s/g, '').length >= 3 
  const nameMaxValid = name.replace(/\s/g, '').length <= 30

  // check user's age
  const oldEnough = isOldEnough(dateOfBirth)

  // password requirements: 8-64 characters (max 72 bytes if ever changed), uppercase, lowercase, & a number
  const passwordValid =
    password.length >= 8 &&
    password.length <= 64 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    // bcrypt can hash up to 72 bytes of a password
    new TextEncoder().encode(password).length <= 72

  // check whether both passwords match
  const passwordsMatch =
    confirmPassword !== '' && password === confirmPassword

  // check if email has a valid format
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  // submission is only allowed when ALL fields are valid
  const formValid =
    nameMinValid &&
    nameMaxValid &&
    emailValid &&
    oldEnough &&
    passwordValid &&
    passwordsMatch &&
    validSecurityQuestions(securityQuestions) &&
    !submitting


// runs when the user submits the form
async function handleSubmit(event) {
  event.preventDefault()

  if (!formValid) return

  setEmailError('')
  setSubmitting(true)

  try {
      // send new account information to back-end
      // back-end is responsible for verifying that all fields are valid
      const user = await apiRequest('/api/auth/signup', {
        method: 'POST',
        body: {
          name,
          email,
          dateOfBirth,
          password,
          confirmPassword,
          securityQuestions
        }
      })

      // log new user in for every page to access
      // same user ID that the back-end now has in MongoDB
      logIn(user)

      // redirect to My Groups after successful registration
      navigate('/groups', {
        state: { signupCompleted: true, user: user },
      })
    } catch (error) {
      // display an error if registration fails
      // e.g. the email already exists or the back-end could not be reached
      setEmailError(error.message)
    } finally {
      // re-enable the submit button if we are still on this page
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#f8f5fb] px-4 py-8">
      <div className="mx-auto max-w-md px-4 py-6">

        <h1 className="text-3xl font-bold text-nyu-violet">
          Create Account
        </h1>

        <p className="mt-2 text-gray-500">
          Join your friends and start making predictions.
        </p>

        {/* create account form */}
        <form onSubmit={handleSubmit} className="mt-6 space-y-5">

          {/* Full Name */}
          <label className="block font-medium">
            Full Name
            <input
              type="text"
              placeholder="Jane Doe"
              autoComplete="name"
              required
              className={inputStyle}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />

            <p className="mt-1 text-xs text-gray-500">
              Between 3-30 characters.
            </p>

            {/* error if name is too short */}
            {name && !nameMinValid && (
              <p className="mt-1 text-sm text-red-600">
                Please enter your full name.
              </p>
            )}

            {/* error if name is too long */}
            {name && !nameMaxValid && (
              <p className="mt-1 text-sm text-red-600">
                Please enter your full name.
              </p>
            )}
          </label>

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
              onChange={(e) => {
                setEmail(e.target.value)
                setEmailError('')
              }}
            />

            {/* error if email format is invalid */}
            {email && !emailValid && (
              <span className="mt-1 block text-sm text-red-600" role="alert">
                Please enter a valid email address.
              </span>
            )}

            {/* error if registration fails */}
            {emailError && (
              <span className="mt-1 block text-sm text-red-600" role="alert">
                {emailError}
              </span>
            )}
          </label>

          {/* date of birth */}
          <label className="block font-medium">
            Date of Birth
            <input
              type="date"
              autoComplete="bday"
              required
              className={inputStyle}
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
            />

            {/* Show an error if the user is under 21 */}
            {dateOfBirth && !oldEnough && (
              <p className="mt-1 text-sm text-red-600">
                You must be at least 21 years old.
              </p>
            )}
          </label>

          {/* password */}
          <label className="block font-medium">
            Password
            <input
              type="password"
              placeholder="Enter your password"
              autoComplete="new-password"
              required
              className={inputStyle}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            <p className="mt-1 text-xs text-gray-500">
              Between 8-64 characters, one uppercase, one lowercase, and one number.
            </p>

            {/* Show an error if the password is invalid */}
            {password && !passwordValid && (
              <p className="mt-1 text-sm text-red-600">
                Password does not meet the requirements.
              </p>
            )}
          </label>

          {/* confirm password */}
          <label className="block font-medium">
            Confirm Password
            <input
              type="password"
              placeholder="Confirm your password"
              autoComplete="new-password"
              required
              className={inputStyle}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            {/* error if passwords don't match */}
            {confirmPassword && !passwordsMatch && (
              <p className="mt-1 text-sm text-red-600">
                Passwords do not match.
              </p>
            )}
          </label>

          <SecurityQuestions
          questions={securityQuestions}
          setQuestions={setSecurityQuestions}
          settingUp
          />

          {/* button disabled until all fields are valid */}
          <button
            type="submit"
            disabled={!formValid}
            className="w-full rounded-lg bg-nyu-violet p-3 font-semibold text-white hover:bg-nyu-ultraviolet disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {submitting ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>

        {/* link to Login screen in case the user came here by accident */}
        <p className="mt-6 text-center text-sm">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-nyu-violet">
            Log in
          </Link>
        </p>

        {/* link to Home screen in case the user came here by accident */}
        <p className="mt-6 text-center text-sm">
          <Link to="/" className="font-semibold text-nyu-violet">
            Back to Home
          </Link>
        </p>
      </div>
    </main>
  )
}

export default CreateAccount
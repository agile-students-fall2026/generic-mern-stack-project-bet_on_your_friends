import { startTransition, useEffect, useState } from 'react'
import { AuthContext } from './auth'
import { hasValidToken, removeToken, saveToken, sessionEndedEvent } from '../services/api'

// where the logged-in user is saved
const storageKey = 'betOnYourFriendsUser'

function loadSavedUser() {
  // missing or expired token -> user has to log in again
  if (!hasValidToken()) {
    sessionStorage.removeItem(storageKey)
    removeToken()
    return null
  }

  try {
    return JSON.parse(sessionStorage.getItem(storageKey))
  } catch {
    return null
  }
}

function AuthProvider({ children }) {
  const [user, setUser] = useState(loadSavedUser)

  // log in with saved user
  // token is saved on its own so saving an updated user later keeps it
  function logIn(newUser) {
    const { token, ...savedUser } = newUser

    if (token) saveToken(token)

    sessionStorage.setItem(storageKey, JSON.stringify(savedUser))
    setUser(savedUser)
  }

  // forget user and their token on log out
  function logOut() {
    sessionStorage.removeItem(storageKey)
    removeToken()
    startTransition(() => setUser(null))
  }

  // back-end rejected token -> forget user so RequireAuth sends them to Log In
  useEffect(() => {
    function handleSessionEnded() {
      sessionStorage.removeItem(storageKey)
      setUser(null)
    }

    window.addEventListener(sessionEndedEvent, handleSessionEnded)

    return () => window.removeEventListener(sessionEndedEvent, handleSessionEnded)
  }, [])

  return (
    <AuthContext.Provider value={{ user, logIn, logOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export default AuthProvider
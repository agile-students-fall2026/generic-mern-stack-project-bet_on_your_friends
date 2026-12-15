// only allows logged-in users through -> checks the JWT front-end sends
const jwt = require("jsonwebtoken");
const User = require("../models/User.js");

// 401 for a missing, invalid or expired token
// tokenRejected lets front-end tell this apart from other 401s
function rejectToken(res, error = "Please log in to continue.") {
  return res.status(401).json({ error, tokenRejected: true });
}

// reject a missing, invalid, or expired token, else set req.user to the logged-in user
async function requireAuth(req, res, next) {
  // front-end sends token in the header as "Authorization: Bearer <token>"
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");

  // no token -> user isn't logged in
  if (scheme !== "Bearer" || !token) {
    return rejectToken(res);
  }

  let payload;

  try {
    // throws if token was changed, signed with a different secret, or has expired
    payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
  } catch (err) {
    const error =
      err.name === "TokenExpiredError"
        ? "Your session has expired. Please log in again."
        : "Please log in to continue.";

    return rejectToken(res, error);
  }

  let user;

  try {
    // ensure account in token still exists in MongoDB
    user = await User.findById(payload.id);
  } catch (err) {
    console.error("Unable to check log in:", err.name, err.message);

    return res
      .status(500)
      .json({ error: "Something went wrong. Please try again." });
  }

  // token is real but account was deleted
  if (!user) {
    return rejectToken(res);
  }

  // reject JWTs issued before the user's password was reset
  if ((payload.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
    return rejectToken(res, "Please log in again.");
  }

  // routes afterwards can use logged-in user
  req.user = user;
  next();
}

module.exports = requireAuth;

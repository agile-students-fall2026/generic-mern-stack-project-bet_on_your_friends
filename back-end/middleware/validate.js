// runs after express-validator checks a route's fields
const { validationResult } = require("express-validator");

// send back first field error, else continue to the route
function validate(req, res, next) {
  const errors = validationResult(req);

  // same { error } shape every other route sends back to front-end
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: errors.array()[0].msg });
  }

  next();
}

module.exports = validate;

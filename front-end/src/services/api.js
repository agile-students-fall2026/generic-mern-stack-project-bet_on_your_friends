// sends requests to Express back-end
// vite forwards every /api request, including uploaded images, to localhost:3000

// where JWT from logging in or creating an account is saved
const tokenKey = "betOnYourFriendsToken";

// event sent when back-end rejects token, AuthProvider listens for it
export const sessionEndedEvent = "betOnYourFriendsSessionEnded";

// get saved token or null if user isn't logged in
export function getToken() {
  return sessionStorage.getItem(tokenKey);
}

// save token back-end sent back
export function saveToken(token) {
  sessionStorage.setItem(tokenKey, token);
}

// forget token on log out
export function removeToken() {
  sessionStorage.removeItem(tokenKey);
}

// check that token is saved and hasn't expired yet
export function hasValidToken() {
  const token = getToken();

  if (!token) return false;

  try {
    // middle part of a JWT is base64url JSON that holds its expiration time in seconds
    const payload = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    );

    return payload.exp * 1000 > Date.now();
  } catch {
    // not a real JWT
    return false;
  }
}

// send a request and return the JSON the back-end sends back
export async function apiRequest(path, { method = "GET", body } = {}) {
  const options = { method, headers: {} };

  // send saved token with every request so back-end knows who is logged in
  const token = getToken();

  if (token) {
    options.headers.Authorization = `Bearer ${token}`;
  }

  // send files as form data and any other data as JSON
  if (body instanceof FormData) {
    options.body = body;
  } else if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;

  try {
    response = await fetch(path, options);
  } catch {
    // fetch fails when the back-end can't be reached
    throw new Error("Could not reach the server. Please try again.");
  }

  // read the JSON body
  const data = await response.json().catch(() => null);

  // 400 and 500 errors
  // keep the status code so pages can handle errors (like 404) differently
  if (!response.ok) {
    // only clear session when back-end rejected token (missing, invalid or expired)
    // other 401s, like a wrong password, stay on page so user can fix field
    if (response.status === 401 && data?.tokenRejected) {
      removeToken();
      window.dispatchEvent(new Event(sessionEndedEvent));
    }

    const error = new Error(
      data?.error || "Something went wrong. Please try again.",
    );
    error.status = response.status;
    throw error;
  }

  return data;
}

// image types and size the back-end accepts for uploads
const imageTypes = ["image/png", "image/jpeg"];
const maxImageSize = 5 * 1024 * 1024;

// upload an image file and return the URL back-end serves it from
export async function uploadImage(file) {
  // check file first so an invalid file is never sent to back-end
  if (!imageTypes.includes(file.type)) {
    throw new Error("Please choose a PNG or JPEG image.");
  }

  if (file.size > maxImageSize) {
    throw new Error("Images must be 5 MB or smaller.");
  }

  const formData = new FormData();

  formData.append("image", file);

  const { url } = await apiRequest("/api/uploads", {
    method: "POST",
    body: formData,
  });

  return url;
}

// show default picture if an uploaded image is broken
export function showFallbackPhoto(fallbackUrl) {
  return (event) => {
    if (event.currentTarget.src !== fallbackUrl)
      event.currentTarget.src = fallbackUrl;
  };
}

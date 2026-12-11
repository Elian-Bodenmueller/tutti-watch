import checkHandler from "./check.js";

export default function handler(request, response) {
  request.query = { ...(request.query || {}), notify: "1" };
  return checkHandler(request, response);
}

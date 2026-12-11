import { createServer } from "node:http";
import { existsSync, createReadStream, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

loadEnvFile();
const port = Number(process.env.PORT || 3000);
const publicDir = resolve("public");
let handlers;

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === "/api/check") {
      await runApi("check", request, response, url);
      return;
    }
    if (url.pathname === "/api/notify") {
      await runApi("notify", request, response, url);
      return;
    }

    serveStatic(url.pathname, response);
  } catch (error) {
    response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: error.message }));
  }
});

server.listen(port, () => {
  console.log(`tutti watch UI: http://localhost:${port}`);
});

async function runApi(name, request, response, url) {
  handlers ||= {
    check: (await import("./api/check.js")).default,
    notify: (await import("./api/notify.js")).default
  };
  request.query = Object.fromEntries(url.searchParams.entries());
  response.status = (code) => {
    response.statusCode = code;
    return response;
  };
  response.json = (value) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(value));
  };
  await handlers[name](request, response);
}

function loadEnvFile() {
  const envPath = resolve(".env");
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

function serveStatic(pathname, response) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(join(publicDir, cleanPath));
  if (!filePath.startsWith(publicDir) || !existsSync(filePath)) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, { "content-type": contentType(filePath) });
  createReadStream(filePath).pipe(response);
}

function contentType(filePath) {
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  }[extname(filePath)] || "application/octet-stream";
}

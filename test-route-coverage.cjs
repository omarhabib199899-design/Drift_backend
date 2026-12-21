/* Every path the mobile app calls must exist on the server. A typo in either
   place shows up here as a 404 "Route not found", instead of as a dead screen
   on a phone. LOCAL MongoDB only. */
process.env.VERCEL = "1";
process.env.NODE_ENV = "test";
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");

const app = require("./src/server");
const User = require("./src/models/User");
const Post = require("./src/models/Post");

// Where the app's API client lives, relative to this repo.
const API_CLIENT = path.resolve(
  __dirname, "..", "..", "..", "..", "drift-mobile", "src", "services", "api.js",
);

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  PASS  ${n}`); };
const bad = (n, m) => { fail++; console.log(`  FAIL  ${n}\n        ${m}`); };

const MARK = `rctest_${Date.now()}`;
let server, base;

(async () => {
  if (!fs.existsSync(API_CLIENT)) {
    console.log(`\nSKIPPED: the app's api.js was not found at\n  ${API_CLIENT}\n`);
    process.exit(0);
  }

  await new Promise((r) => mongoose.connection.once("connected", r));
  assert.ok(
    mongoose.connection.host.includes("localhost") || mongoose.connection.host.includes("127.0.0.1"),
    "REFUSING TO RUN: not a local database",
  );

  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;

  const guest = await User.create({
    name: "Route guest", email: `${MARK}@example.com`,
    password: "Passw0rd!23", phone: "01000000000",
    role: "super_admin", isEmailVerified: true,
  });
  const token = guest.getSignedJwtToken();

  // A real post, so :id paths resolve to something rather than 404ing for
  // the wrong reason.
  const post = await Post.create({ author: guest._id, body: "Route coverage probe." });

  // ── Pull the paths straight out of the app's api.js ─────────────────────
  const src = fs.readFileSync(API_CLIENT, "utf8");
  const section = src.slice(src.indexOf("// ── Rewards"));

  const found = new Set();

  // api.get("/x", …) and friends.
  const viaHelper = /api\.(get|post|put|delete)\(\s*[`"](\/[^`"?]*)/g;
  let m;
  while ((m = viaHelper.exec(section))) {
    found.add(`${m[1].toUpperCase()} ${m[2]}`);
  }

  // Raw fetch(`${BASE_URL}/x`) — the multipart upload and the photo URL take
  // this route, and they are the two most likely to drift, so they must be
  // covered rather than quietly skipped.
  const viaFetch = /\$\{BASE_URL\}(\/[^`"?]*)/g;
  while ((m = viaFetch.exec(section))) {
    const after = section.slice(m.index, m.index + 400);
    const method = /method:\s*"(GET|POST|PUT|DELETE)"/.exec(after);
    found.add(`${method ? method[1] : "GET"} ${m[1]}`);
  }

  console.log(`\nPaths found in the app's api.js: ${found.size}`);

  // Fill in the ids the app would supply at runtime.
  const concrete = (p) =>
    p
      .replace(/\$\{id\}/g, String(post._id))
      .replace(/\$\{commentId\}/g, String(post._id))
      .replace(/\$\{fileId\}/g, "507f1f77bcf86cd799439011")
      .replace(/\$\{page\}/g, "1")
      .replace(/\$\{qs\.toString\(\)\}/g, "page=1")
      .replace(/\$\{[^}]+\}/g, "1");

  console.log("");
  for (const entry of [...found].sort()) {
    const [method, template] = entry.split(" ");
    const url = `${base}/api${concrete(template)}`;

    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(method === "GET" || method === "DELETE" ? {} : { "Content-Type": "application/json" }),
      },
      body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify({}),
    });

    let body = null;
    try { body = await res.json(); } catch (_) {}

    // A route that does not exist answers with the server's catch-all.
    const missing =
      res.status === 404 && body && /Route .* not found/.test(body.error || "");

    if (missing) bad(entry, `no such route on the server (${body.error})`);
    else ok(`${entry} → ${res.status}`);
  }

  await Promise.all([
    User.deleteOne({ _id: guest._id }),
    Post.deleteOne({ _id: post._id }),
  ]);

  console.log(`\n${pass} reachable, ${fail} missing\n`);
  server.close();
  await mongoose.disconnect();
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error("\nTEST HARNESS CRASHED:", err); process.exit(1); });

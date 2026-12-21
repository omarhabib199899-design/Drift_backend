/* A password reset has to survive leaving the app and coming back.
   This covers the whole round trip: the address the email prints, the page
   that address serves, and the drift:// link inside it. LOCAL MongoDB only. */
process.env.VERCEL = "1";
process.env.NODE_ENV = "test";
require("dotenv").config();

const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");

// Capture outgoing mail instead of sending it, before anything requires it.
const sendEmail = require("./src/utils/sendEmail");
const sent = [];
require.cache[require.resolve("./src/utils/sendEmail")].exports = async (opts) => {
  sent.push(opts);
};

const app = require("./src/server");
const User = require("./src/models/User");

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`  PASS  ${n}`); };
const bad = (n, m) => { fail++; console.log(`  FAIL  ${n}\n        ${m}`); };
const check = (n, fn) => { try { fn(); ok(n); } catch (e) { bad(n, e.message); } };

const MARK = `link_${Date.now()}`;
let server, port;

const req = (method, path, { body, headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request(
      { host: "127.0.0.1", port, method, path,
        headers: { ...(payload ? { "Content-Type": "application/json" } : {}), ...headers } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: data }));
      },
    );
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });

(async () => {
  await new Promise((r) => mongoose.connection.once("connected", r));
  assert.ok(
    mongoose.connection.host.includes("localhost") || mongoose.connection.host.includes("127.0.0.1"),
    "REFUSING TO RUN: not a local database",
  );

  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once("listening", r));
  port = server.address().port;

  const user = await User.create({
    name: "Link tester", email: `${MARK}@example.com`,
    password: "Passw0rd!23", phone: "01000000000",
    role: "guest", isEmailVerified: true,
  });

  console.log("\n── The address the email prints ──────────────────────────");

  // The old code read process.env.API_URL with no fallback. Prove the link is
  // still whole when that variable is missing, because on the deployed server
  // nobody can see whether it is set.
  const savedApiUrl = process.env.API_URL;
  delete process.env.API_URL;

  sent.length = 0;
  let res = await req("POST", "/api/auth/forgotpassword", { body: { email: user.email } });
  check("forgot-password answers 200", () => assert.strictEqual(res.status, 200));
  check("an email was queued", () => assert.strictEqual(sent.length, 1));

  const html = sent[0] ? sent[0].html : "";
  const linkMatch = /href="([^"]*reset-redirect[^"]*)"/.exec(html);
  check("the email carries a reset link", () => assert.ok(linkMatch, "no reset-redirect href in the email"));

  const emailedUrl = linkMatch ? linkMatch[1] : "";
  check("the link is not 'undefined/...' with API_URL unset", () =>
    assert.ok(!/^undefined/.test(emailedUrl), `link was: ${emailedUrl}`));
  check("the link is absolute and http(s)", () =>
    assert.ok(/^https?:\/\/[^/]+\/api\/auth\/reset-redirect\/[a-f0-9]{40}$/.test(emailedUrl),
      `link was: ${emailedUrl}`));

  // And that an explicitly configured API_URL still wins, trailing slash or not.
  process.env.API_URL = "https://drift-backend-opal.vercel.app/";
  sent.length = 0;
  await req("POST", "/api/auth/forgotpassword", { body: { email: user.email } });
  const configured = /href="([^"]*reset-redirect[^"]*)"/.exec(sent[0].html)[1];
  check("a configured API_URL is used, with no doubled slash", () =>
    assert.ok(/^https:\/\/drift-backend-opal\.vercel\.app\/api\/auth\/reset-redirect\/[a-f0-9]{40}$/
      .test(configured), `link was: ${configured}`));
  if (savedApiUrl === undefined) delete process.env.API_URL; else process.env.API_URL = savedApiUrl;

  const token = configured.split("/").pop();

  console.log("\n── The page that link opens ──────────────────────────────");

  res = await req("GET", `/api/auth/reset-redirect/${token}`);
  check("it answers 200, not a redirect", () =>
    assert.strictEqual(res.status, 200,
      `got ${res.status}. A 302 into drift:// is what Chrome silently drops.`));
  check("it is served as HTML", () =>
    assert.ok(/text\/html/.test(res.headers["content-type"] || ""), res.headers["content-type"]));
  check("the page offers the deep link as a tappable anchor", () =>
    assert.ok(res.text.includes(`href="drift://resetpassword/${token}"`),
      "no drift://resetpassword anchor on the page"));
  check("the page carries no inline script for helmet's CSP to block", () =>
    assert.ok(!/<script/i.test(res.text), "an inline <script> would be blocked"));
  check("the page tells the reader what to do", () =>
    assert.ok(/Open Drift/.test(res.text)));

  console.log("\n── The invite link, which breaks the same way ────────────");

  const inviteToken = "b".repeat(40);
  res = await req("GET", `/api/auth/invite-redirect/${inviteToken}`);
  check("invite link answers 200 with a page", () => assert.strictEqual(res.status, 200));
  check("invite page offers the acceptinvite deep link", () =>
    assert.ok(res.text.includes(`href="drift://acceptinvite/${inviteToken}"`)));

  console.log("\n── Rubbish in the URL ────────────────────────────────────");

  res = await req("GET", "/api/auth/reset-redirect/not-a-real-token");
  check("a malformed token is refused, not echoed", () =>
    assert.strictEqual(res.status, 400));

  const xss = encodeURIComponent('"><script>alert(1)</script>');
  res = await req("GET", `/api/auth/reset-redirect/${xss}`);
  check("an injected tag never reaches the page", () => {
    assert.strictEqual(res.status, 400);
    assert.ok(!/<script>alert/.test(res.text), "the payload was reflected unescaped");
  });

  console.log("\n── Reset still works end to end ──────────────────────────");

  res = await req("PUT", `/api/auth/resetpassword/${token}`,
    { body: { password: "BrandNew!456" } });
  check("the token from the email actually resets the password", () =>
    assert.strictEqual(res.status, 200, res.text.slice(0, 200)));

  res = await req("POST", "/api/auth/login",
    { body: { email: user.email, password: "BrandNew!456" } });
  check("the new password signs in", () => assert.strictEqual(res.status, 200, res.text.slice(0, 200)));

  res = await req("POST", "/api/auth/login",
    { body: { email: user.email, password: "Passw0rd!23" } });
  check("the old password no longer signs in", () => assert.strictEqual(res.status, 401));

  res = await req("PUT", `/api/auth/resetpassword/${token}`,
    { body: { password: "Again!7890" } });
  check("the same link cannot be used twice", () => assert.strictEqual(res.status, 400));

  await User.deleteOne({ _id: user._id });
  server.close();
  await mongoose.disconnect();

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

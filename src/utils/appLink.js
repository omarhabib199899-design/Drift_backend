// Links that have to travel out of the app and come back in.
//
// Two things make these fragile, and both are handled here.
//
// 1. The address the email prints. It was built from process.env.API_URL with
//    no fallback, so an unset variable produced "undefined/api/auth/...". The
//    recipient then has a link that cannot resolve at all. We fall back to the
//    host that served the request, which on Vercel arrives in x-forwarded-*.
//
// 2. Handing the browser a custom scheme. The old handler answered with a 302
//    to drift://… — and Chrome, which is what Gmail opens links in on Android,
//    refuses to follow a redirect into an external scheme unless a person
//    asked for it. The redirect was silently dropped and the reader was left
//    on a blank page. So we answer with a page carrying a button instead: a
//    tap is the user gesture Chrome wants, and it works on iOS too.
//
// The page deliberately runs no script. helmet's default CSP blocks inline
// script, and a meta refresh into an unhandled scheme shows a browser error,
// so neither is worth the saved tap.

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

// A 40-character hex string is what getResetPasswordToken and getInviteToken
// both produce. Anything else never came from us, so it never reaches the page.
const isToken = (t) => typeof t === "string" && /^[a-f0-9]{40}$/i.test(t);

const baseUrl = (req) => {
  const configured = (process.env.API_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;

  const host = req.get("x-forwarded-host") || req.get("host");
  if (!host) return "";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  return `${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`;
};

const openAppPage = ({ deepLink, heading, body, action }) => `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(heading)}</title>
<style>
  body { margin:0; min-height:100vh; display:flex; align-items:center;
         justify-content:center; background:#0B132B; color:#E8EDF7;
         font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
         padding:24px; box-sizing:border-box; }
  .card { max-width:360px; text-align:center; }
  h1 { font-size:22px; margin:0 0 12px; }
  p  { font-size:15px; line-height:1.55; color:#A7B2C9; margin:0 0 28px; }
  a.btn { display:block; background:#19B7AC; color:#06211F; text-decoration:none;
          font-size:16px; font-weight:600; padding:16px 20px; border-radius:14px; }
  small { display:block; margin-top:22px; font-size:13px; color:#6F7C97; line-height:1.5; }
</style>
</head><body><div class="card">
  <h1>${escapeHtml(heading)}</h1>
  <p>${escapeHtml(body)}</p>
  <a class="btn" href="${escapeHtml(deepLink)}">${escapeHtml(action)}</a>
  <small>Nothing happens? Install Drift first, then open this link again.</small>
</div></body></html>`;

const expiredPage = (heading, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(heading)}</title>
<style>
  body { margin:0; min-height:100vh; display:flex; align-items:center;
         justify-content:center; background:#0B132B; color:#E8EDF7;
         font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
         padding:24px; box-sizing:border-box; text-align:center; }
  h1 { font-size:22px; margin:0 0 12px; } p { color:#A7B2C9; line-height:1.55; }
</style></head><body><div>
  <h1>${escapeHtml(heading)}</h1><p>${escapeHtml(body)}</p>
</div></body></html>`;

module.exports = { baseUrl, openAppPage, expiredPage, isToken, escapeHtml };

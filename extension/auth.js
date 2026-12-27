// Classificazione condivisa di accesso e verifica. Niente innerHTML.
(function authShared(root) {
  "use strict";

  function urlIsLoginAddress(url) {
    try {
      const u = new URL(url);
      const host = String(u.hostname || "").toLowerCase();
      if (host === "accounts.google.com" || host.endsWith(".accounts.google.com")) return true;
      if (host === "idmsa.apple.com") return true;
      if (host.startsWith("login.") || host.startsWith("sso.") || host.startsWith("auth.")) return true;
      const segs = String(u.pathname || "").toLowerCase().split("/").filter(Boolean);
      for (const seg of segs) {
        if (seg === "login" || seg === "signin" || seg === "sign-in" || seg === "sso" || seg === "oauth" || seg === "authorize") {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  function leftOwnAddress(original, finalUrl) {
    if (!original || !finalUrl) return false;
    try {
      const a = new URL(original);
      const b = new URL(finalUrl);
      return a.origin !== b.origin || a.pathname !== b.pathname || a.search !== b.search;
    } catch {
      return original !== finalUrl;
    }
  }

  function textLen(text) {
    return String(text || "").replace(/\s+/g, " ").trim().length;
  }

  function signWordsOf(title, text) {
    return /accedi|sign in|log in|apple id|google account|inserisci le credenziali|email o numero/i.test(
      String(title || "") + " " + String(text || "")
    );
  }

  function classifyPageAuth(info) {
    const rec = info && typeof info === "object" ? info : {};
    const status = rec.status;
    const original = rec.originalUrl || "";
    const url = rec.url || original || "";
    const title = String(rec.title || "");
    const text = String(rec.text || "");
    const len = typeof rec.len === "number" ? rec.len : textLen(text);
    const password = Boolean(rec.password);
    const email = Boolean(rec.email);
    const signWords = rec.signWords == null ? signWordsOf(title, text) : Boolean(rec.signWords);
    const prevWasLogin = Boolean(rec.prevWasLogin);
    const hasChallengeForm = Boolean(rec.hasChallengeForm);
    const hasTurnstile = Boolean(rec.hasTurnstile);

    if (status === 401) return { kind: "login", login: true, challenge: false };

    if (original && url && leftOwnAddress(original, url) && urlIsLoginAddress(url)) {
      return { kind: "login", login: true, challenge: false };
    }

    const lowTitle = title.toLowerCase();
    const blob = (title + " " + text).toLowerCase();
    const cfTitle = /just a moment|attention required|cloudflare/.test(lowTitle);
    const challenge = len < 600 && (
      (cfTitle && (hasChallengeForm || hasTurnstile)) ||
      /verify you are human/.test(blob) ||
      /ci siamo quasi/.test(blob)
    );
    if (challenge) return { kind: "challenge", login: false, challenge: true };

    if (!prevWasLogin && len < 600 && (password || (email && signWords))) {
      return { kind: "login", login: true, challenge: false };
    }

    return { kind: "", login: false, challenge: false };
  }

  function copyLooksLogin(title, text) {
    const len = textLen(text);
    if (len >= 600) return false;
    const blob = (String(title || "") + " " + String(text || "")).toLowerCase();
    return /accedi|sign in|log in|password|inserisci le credenziali|email o numero/.test(blob);
  }

  function signalsFromHtml(html) {
    const raw = String(html || "");
    let title = "";
    let text = raw;
    let password = /<input[^>]*type=["']password["']/i.test(raw);
    let email = /<input[^>]*(type=["']email["']|autocomplete=["']username["']|name=["'][^"']*(?:email|user|login))/i.test(raw);
    let hasChallengeForm = /id=["']challenge-form["']/i.test(raw);
    let hasTurnstile = /cf-turnstile|cf-challenge/i.test(raw);
    try {
      const parsed = new DOMParser().parseFromString(raw, "text/html");
      title = parsed.title || "";
      text = parsed.body ? String(parsed.body.textContent || "") : raw;
      password = Boolean(parsed.querySelector('input[type="password"]'));
      email = Boolean(parsed.querySelector(
        'input[type="email"], input[autocomplete="username"], input[name*="email" i], input[id*="email" i], input[name="account"]'
      ));
      hasChallengeForm = Boolean(parsed.querySelector("#challenge-form"));
      hasTurnstile = Boolean(parsed.querySelector(".cf-turnstile, [name='cf-turnstile-response'], #cf-challenge-running"));
    } catch {
      text = raw.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    }
    return {
      title,
      text,
      len: textLen(text),
      password,
      email,
      signWords: signWordsOf(title, text + " " + raw),
      hasChallengeForm,
      hasTurnstile,
    };
  }

  // Il numero davanti al titolo è solo nostro e si riscrive ogni volta: mai salvarlo, mai sommarne due.
  root.cartavelinaTitle = (title) => {
    const t = String(title || "").trim();
    return t.replace(/^(?:\(\d+\+?\)\s*)+(?=\S)/, "");
  };

  root.cartavelinaAuth = {
    urlIsLoginAddress,
    leftOwnAddress,
    classifyPageAuth,
    copyLooksLogin,
    signalsFromHtml,
    signWordsOf,
    textLen,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

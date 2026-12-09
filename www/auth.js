/**
 * PdfTrix by ShivTrix Enterprises - Cloudflare D1 Auth Module
 * Works on both GitHub Pages (with configurable Cloudflare Worker URL) and Cloudflare Workers (same-origin /api).
 * - Single Super Admin (SUPER_ADMIN_SECRET) creates/manages client accounts (e.g. client01)
 * - Clients sign in with username + password to unlock the PdfTrix Studio
 */
(() => {
  "use strict";

  const API_URL_KEY = "pdftrix_cf_api_url";
  const CLIENT_TOKEN_KEY = "pdftrix_client_token";
  const CLIENT_PROFILE_KEY = "pdftrix_client_profile";
  const SUPER_TOKEN_KEY = "pdftrix_super_token";

  // Optional: set your deployed Cloudflare Worker URL here if hosting on GitHub Pages,
  // e.g. "https://pdftrix.<your-subdomain>.workers.dev/api"
  const DEFAULT_CF_WORKER_API = "";

  function getApiUrl() {
    const saved = (localStorage.getItem(API_URL_KEY) || "").trim();
    if (saved) return saved;
    if (DEFAULT_CF_WORKER_API) return DEFAULT_CF_WORKER_API;
    if (typeof location !== "undefined" && location.hostname.endsWith(".workers.dev")) {
      return location.origin + "/api";
    }
    return "/api";
  }

  function setApiUrl(u) {
    const clean = String(u || "").trim().replace(/\/+$/, "");
    if (!clean) {
      localStorage.removeItem(API_URL_KEY);
      return;
    }
    const normalized = clean.endsWith("/api") ? clean : clean + "/api";
    localStorage.setItem(API_URL_KEY, normalized);
  }

  async function apiCall(action, payload = {}, tokenKey = "") {
    const url = getApiUrl();
    const body = { ...payload, action };
    if (tokenKey) {
      body.auth_token = sessionStorage.getItem(tokenKey) || localStorage.getItem(tokenKey) || "";
    }
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    } catch (e) {
      throw new Error("Cannot reach Cloudflare Worker API (" + url + "). Set your Worker URL below.");
    }
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error("Non-JSON response from " + url + ". Check your Cloudflare Worker URL.");
    }
    if (!res.ok || data.ok === false || data.status === "error") {
      throw new Error(data.message || data.error || "Request failed.");
    }
    return data;
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function injectStyles() {
    if (document.getElementById("pdftrix-auth-css")) return;
    const st = document.createElement("style");
    st.id = "pdftrix-auth-css";
    st.textContent = `
      .ptx-gate{position:fixed;inset:0;z-index:9999;background:rgba(10,16,32,.88);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto}
      .ptx-card{background:#ffffff;color:#111827;border:1px solid #e5e7eb;border-radius:16px;width:min(440px,100%);padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:system-ui,-apple-system,sans-serif}
      .ptx-card.wide{width:min(960px,100%)}
      .ptx-card h2{margin:0 0 4px;font-size:1.35rem;text-align:center;color:#14213d}
      .ptx-sub{margin:0 0 16px;text-align:center;font-size:.78rem;color:#64748b;font-weight:600;letter-spacing:.03em}
      .ptx-in{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:.95rem;margin-bottom:10px;background:#fff;color:#0f172a}
      .ptx-in:focus{outline:2px solid #1d4ed8;border-color:#1d4ed8}
      .ptx-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
      .ptx-btn{padding:10px 16px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-weight:600;cursor:pointer;font-size:.9rem;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
      .ptx-btn.primary{background:#14213d;border-color:#14213d;color:#fff}
      .ptx-btn.accent{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
      .ptx-btn.danger{background:#b91c1c;border-color:#b91c1c;color:#fff}
      .ptx-btn.sm{padding:6px 10px;font-size:.8rem;border-radius:8px}
      .ptx-err{color:#b91c1c;font-size:.84rem;min-height:1.2em;margin-top:8px;text-align:center}
      .ptx-ok{color:#15803d;font-size:.84rem;margin-top:6px;text-align:center}
      .ptx-bar{position:fixed;bottom:10px;right:12px;z-index:9000;background:#14213d;color:#fff;padding:6px 12px;border-radius:999px;font-size:.78rem;display:flex;align-items:center;gap:8px;box-shadow:0 6px 18px rgba(0,0,0,.25)}
      .ptx-bar button{background:rgba(255,255,255,.15);border:0;color:#fff;border-radius:999px;padding:3px 9px;cursor:pointer;font-size:.75rem;font-weight:600}
      .ptx-tbl{width:100%;border-collapse:collapse;font-size:.88rem;margin-top:12px}
      .ptx-tbl th,.ptx-tbl td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left}
      .ptx-tbl th{background:#f8fafc;color:#475569;font-weight:700}
      .ptx-badge{padding:2px 8px;border-radius:999px;font-size:.72rem;font-weight:700}
      .ptx-badge.on{background:#dcfce7;color:#166534}
      .ptx-badge.off{background:#fee2e2;color:#991b1b}
      details.ptx-cfg{margin-top:14px;border-top:1px solid #e2e8f0;padding-top:10px;font-size:.82rem;color:#475569}
      details.ptx-cfg summary{cursor:pointer;font-weight:600}
    `;
    document.head.appendChild(st);
  }

  function workerConfigHtml() {
    return `
      <details class="ptx-cfg">
        <summary>Cloudflare Worker Connection</summary>
        <div style="margin-top:8px">
          <input id="ptxWorkerUrl" class="ptx-in" placeholder="https://pdftrix.<subdomain>.workers.dev/api" value="${esc(getApiUrl())}">
          <div class="ptx-row">
            <button type="button" id="ptxSaveUrl" class="ptx-btn sm">Save Worker URL</button>
            <button type="button" id="ptxPingUrl" class="ptx-btn sm">Test Connection</button>
          </div>
        </div>
      </details>
    `;
  }

  function bindWorkerConfig(container, statusEl) {
    const saveBtn = container.querySelector("#ptxSaveUrl");
    const pingBtn = container.querySelector("#ptxPingUrl");
    const urlIn = container.querySelector("#ptxWorkerUrl");
    if (saveBtn && urlIn) {
      saveBtn.onclick = () => {
        setApiUrl(urlIn.value);
        if (statusEl) { statusEl.className = "ptx-ok"; statusEl.textContent = "Saved Worker URL: " + getApiUrl(); }
      };
    }
    if (pingBtn && urlIn) {
      pingBtn.onclick = async () => {
        setApiUrl(urlIn.value);
        try {
          const r = await apiCall("ping");
          if (statusEl) { statusEl.className = "ptx-ok"; statusEl.textContent = "Connected: " + (r.service || "OK"); }
        } catch (e) {
          if (statusEl) { statusEl.className = "ptx-err"; statusEl.textContent = e.message; }
        }
      };
    }
  }

  // ==================== CLIENT GATE (index.html) ====================
  function showClientGate(errMsg = "") {
    injectStyles();
    let gate = document.getElementById("ptxClientGate");
    if (!gate) {
      gate = document.createElement("div");
      gate.id = "ptxClientGate";
      gate.className = "ptx-gate";
      document.body.appendChild(gate);
    }
    let savedUser = "";
    try { savedUser = JSON.parse(localStorage.getItem(CLIENT_PROFILE_KEY) || "{}").username || ""; } catch (_) {}

    gate.innerHTML = `
      <div class="ptx-card">
        <img src="./icons/icon-192.png" alt="PdfTrix" style="width:68px;height:68px;border-radius:16px;display:block;margin:0 auto 10px">
        <h2>PdfTrix Client Sign-In</h2>
        <p class="ptx-sub">SHIVTRIX ENTERPRISES · CLOUDFLARE D1 AUTH</p>
        <input id="ptxUser" class="ptx-in" placeholder="Client Username (e.g. client01)" autocomplete="username" value="${esc(savedUser)}">
        <input id="ptxPass" class="ptx-in" type="password" placeholder="Password" autocomplete="current-password">
        <div class="ptx-row">
          <button type="button" id="ptxLoginBtn" class="ptx-btn primary" style="flex:1">Sign In</button>
          <a href="./superadmin.html" class="ptx-btn">Super Admin</a>
        </div>
        <div id="ptxStatus" class="ptx-err">${esc(errMsg)}</div>
        ${workerConfigHtml()}
      </div>
    `;

    const uIn = gate.querySelector("#ptxUser");
    const pIn = gate.querySelector("#ptxPass");
    const statusEl = gate.querySelector("#ptxStatus");
    bindWorkerConfig(gate, statusEl);

    const doLogin = async () => {
      statusEl.className = "ptx-err";
      statusEl.textContent = "Signing in...";
      try {
        const r = await apiCall("client_login", { username: uIn.value.trim(), password: pIn.value });
        sessionStorage.setItem(CLIENT_TOKEN_KEY, r.auth_token);
        localStorage.setItem(CLIENT_TOKEN_KEY, r.auth_token);
        localStorage.setItem(CLIENT_PROFILE_KEY, JSON.stringify(r.client));
        gate.remove();
        mountSessionBar(r.client);
      } catch (e) {
        statusEl.textContent = e.message;
      }
    };

    gate.querySelector("#ptxLoginBtn").onclick = doLogin;
    pIn.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
  }

  function mountSessionBar(client) {
    injectStyles();
    let bar = document.getElementById("ptxSessionBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "ptxSessionBar";
      bar.className = "ptx-bar";
      document.body.appendChild(bar);
    }
    bar.innerHTML = `
      <span>${esc(client.company_name || client.username)} (<b>${esc(client.username)}</b>)</span>
      <button type="button" id="ptxSignOutBtn">Sign out</button>
    `;
    bar.querySelector("#ptxSignOutBtn").onclick = async () => {
      try { await apiCall("logout", {}, CLIENT_TOKEN_KEY); } catch (_) {}
      sessionStorage.removeItem(CLIENT_TOKEN_KEY);
      localStorage.removeItem(CLIENT_TOKEN_KEY);
      bar.remove();
      showClientGate();
    };
  }

  async function initClientPage() {
    const token = sessionStorage.getItem(CLIENT_TOKEN_KEY) || localStorage.getItem(CLIENT_TOKEN_KEY) || "";
    if (!token) {
      showClientGate();
      return;
    }
    try {
      const r = await apiCall("client_verify", {}, CLIENT_TOKEN_KEY);
      localStorage.setItem(CLIENT_PROFILE_KEY, JSON.stringify(r.client));
      mountSessionBar(r.client);
    } catch (e) {
      sessionStorage.removeItem(CLIENT_TOKEN_KEY);
      localStorage.removeItem(CLIENT_TOKEN_KEY);
      showClientGate(e.message);
    }
  }

  // ==================== SUPER ADMIN PAGE (superadmin.html) ====================
  function showSuperLogin(root, errMsg = "") {
    root.innerHTML = `
      <div class="ptx-gate" style="position:static;min-height:100vh;background:#0a1020">
        <div class="ptx-card">
          <img src="./icons/icon-192.png" alt="PdfTrix" style="width:68px;height:68px;border-radius:16px;display:block;margin:0 auto 10px">
          <h2>Super Admin</h2>
          <p class="ptx-sub">PDFTRIX BY SHIVTRIX ENTERPRISES · CLOUDFLARE D1</p>
          <input id="saSecret" class="ptx-in" type="password" placeholder="Super Admin Secret Key" autocomplete="off">
          <div class="ptx-row">
            <button type="button" id="saLoginBtn" class="ptx-btn primary" style="flex:1">Sign In</button>
            <a href="./index.html" class="ptx-btn">Client Portal</a>
          </div>
          <div id="saStatus" class="ptx-err">${esc(errMsg)}</div>
          ${workerConfigHtml()}
        </div>
      </div>
    `;
    const statusEl = root.querySelector("#saStatus");
    bindWorkerConfig(root, statusEl);
    const sIn = root.querySelector("#saSecret");
    const go = async () => {
      statusEl.className = "ptx-err";
      statusEl.textContent = "Authenticating...";
      try {
        const r = await apiCall("super_login", { secret: sIn.value.trim() });
        sessionStorage.setItem(SUPER_TOKEN_KEY, r.auth_token);
        renderSuperDashboard(root);
      } catch (e) {
        statusEl.textContent = e.message;
      }
    };
    root.querySelector("#saLoginBtn").onclick = go;
    sIn.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  }

  async function renderSuperDashboard(root) {
    root.innerHTML = `
      <div style="min-height:100vh;background:#f1f5f9;padding:20px;font-family:system-ui,-apple-system,sans-serif">
        <div class="ptx-card wide" style="margin:0 auto">
          <div class="ptx-row" style="justify-content:space-between;margin-bottom:14px">
            <div class="ptx-row">
              <img src="./icons/icon-192.png" alt="PdfTrix" style="width:42px;height:42px;border-radius:10px">
              <div>
                <h2 style="text-align:left;margin:0">PdfTrix Client Accounts</h2>
                <div style="font-size:.8rem;color:#64748b">Single Super Admin · Create & Manage Client Logins (e.g. client01)</div>
              </div>
            </div>
            <div class="ptx-row">
              <a href="./index.html" class="ptx-btn sm">Open App</a>
              <button type="button" id="saOut" class="ptx-btn sm danger">Sign out</button>
            </div>
          </div>

          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:14px">
            <div style="font-weight:700;margin-bottom:8px;color:#14213d">Create or Update Client Account</div>
            <div class="ptx-row">
              <input id="cUser" class="ptx-in" style="flex:1 1 160px;margin:0" placeholder="Username (e.g. client01)">
              <input id="cPass" class="ptx-in" style="flex:1 1 160px;margin:0" type="password" placeholder="Password (6+ chars)">
              <input id="cComp" class="ptx-in" style="flex:1 1 200px;margin:0" placeholder="Client / Business Name">
              <input id="cNote" class="ptx-in" style="flex:1 1 140px;margin:0" placeholder="Plan / Notes" value="Standard">
              <button type="button" id="cSave" class="ptx-btn accent">Save Client</button>
            </div>
            <div id="saMsg" class="ptx-ok" style="text-align:left"></div>
          </div>

          <div id="saList">Loading clients from Cloudflare D1...</div>
        </div>
      </div>
    `;

    root.querySelector("#saOut").onclick = () => {
      sessionStorage.removeItem(SUPER_TOKEN_KEY);
      showSuperLogin(root);
    };

    const msgEl = root.querySelector("#saMsg");
    const listEl = root.querySelector("#saList");

    async function loadList() {
      try {
        const r = await apiCall("super_list_clients", {}, SUPER_TOKEN_KEY);
        const clients = r.clients || [];
        if (!clients.length) {
          listEl.innerHTML = `<p style="color:#64748b;text-align:center;padding:20px">No client accounts yet. Create <b>client01</b> above.</p>`;
          return;
        }
        listEl.innerHTML = `
          <table class="ptx-tbl">
            <thead>
              <tr><th>Username</th><th>Client / Business</th><th>Plan</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${clients.map((c) => `
                <tr>
                  <td><b>${esc(c.username)}</b></td>
                  <td>${esc(c.company_name)}</td>
                  <td>${esc(c.plan_notes || "Standard")}</td>
                  <td><span class="ptx-badge ${c.status === "ACTIVE" ? "on" : "off"}">${esc(c.status)}</span></td>
                  <td>
                    <button type="button" class="ptx-btn sm" data-edit="${esc(c.username)}" data-comp="${esc(c.company_name)}" data-note="${esc(c.plan_notes || "Standard")}">Edit</button>
                    <button type="button" class="ptx-btn sm" data-toggle="${esc(c.client_id)}" data-next="${c.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE"}">${c.status === "ACTIVE" ? "Suspend" : "Activate"}</button>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        `;

        listEl.querySelectorAll("[data-edit]").forEach((btn) => {
          btn.onclick = () => {
            root.querySelector("#cUser").value = btn.getAttribute("data-edit");
            root.querySelector("#cComp").value = btn.getAttribute("data-comp");
            root.querySelector("#cNote").value = btn.getAttribute("data-note");
            root.querySelector("#cPass").value = "";
            root.querySelector("#cPass").focus();
          };
        });

        listEl.querySelectorAll("[data-toggle]").forEach((btn) => {
          btn.onclick = async () => {
            try {
              await apiCall("super_toggle_client", {
                client_id: btn.getAttribute("data-toggle"),
                status: btn.getAttribute("data-next")
              }, SUPER_TOKEN_KEY);
              loadList();
            } catch (e) {
              msgEl.className = "ptx-err";
              msgEl.textContent = e.message;
            }
          };
        });
      } catch (e) {
        sessionStorage.removeItem(SUPER_TOKEN_KEY);
        showSuperLogin(root, e.message);
      }
    }

    root.querySelector("#cSave").onclick = async () => {
      msgEl.className = "ptx-ok";
      msgEl.textContent = "Saving...";
      try {
        const r = await apiCall("super_upsert_client", {
          username: root.querySelector("#cUser").value.trim(),
          password: root.querySelector("#cPass").value,
          company_name: root.querySelector("#cComp").value.trim(),
          plan_notes: root.querySelector("#cNote").value.trim() || "Standard"
        }, SUPER_TOKEN_KEY);
        msgEl.textContent = r.message || "Saved";
        root.querySelector("#cPass").value = "";
        loadList();
      } catch (e) {
        msgEl.className = "ptx-err";
        msgEl.textContent = e.message;
      }
    };

    loadList();
  }

  function initSuperAdminPage() {
    injectStyles();
    const root = document.getElementById("superAdminApp");
    if (!root) return;
    if (sessionStorage.getItem(SUPER_TOKEN_KEY)) {
      renderSuperDashboard(root);
    } else {
      showSuperLogin(root);
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    if (document.getElementById("superAdminApp")) {
      initSuperAdminPage();
    } else {
      initClientPage();
    }
  });
})();

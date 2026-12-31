import express from "express";
import crypto from "crypto";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const BOT_SECRET = process.env.BOT_SECRET || "change-me-bot-secret";
// Đổi theo đúng định dạng link rút gọn của tài khoản Layma bạn dùng
const LAYMA_PREFIX = process.env.LAYMA_PREFIX || "https://layma.com/create?url=";

const THIRTY_SIX_HOURS_MS = 36 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;

// Tạm dùng Map cho bản chạy thử; lên production nên chuyển sang SQLite/Postgres/Redis
const pendingStates = new Map(); // state -> { hwid, expiresAt }
const keysDb = new Map();        // key -> { tier, hwid, expiresAt, redeemedBy }
const vouchersDb = new Map([
  ["VIP-ORDER-001", { used: false, days: 30 }],
]);

function genKey(prefix) {
  return `${prefix}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
}

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function layout(title, body) {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --bg: #f3fbfe;
      --card: #ffffff;
      --accent: #95E4F5;
      --accent-dark: #1588a8;
      --text: #0f2933;
      --muted: #53707c;
      --border: #d5eef5;
    }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: linear-gradient(160deg, var(--bg), #e2f7fc); color: var(--text); padding: 20px;
    }
    .card {
      width: 100%; max-width: 520px; background: var(--card); border: 1px solid var(--border);
      border-radius: 18px; padding: 24px; box-shadow: 0 14px 36px rgba(21, 136, 168, 0.08);
    }
    .badge {
      display: inline-block; background: var(--accent); color: var(--text);
      font-weight: 700; font-size: 12px; padding: 5px 10px; border-radius: 999px;
    }
    h1 { margin: 12px 0 6px; font-size: 24px; }
    p { margin: 0 0 14px; color: var(--muted); line-height: 1.5; }
    .row { display: flex; gap: 10px; margin-bottom: 12px; }
    input {
      flex: 1; padding: 12px 14px; border-radius: 12px; border: 1px solid #bfe4ee;
      font-size: 14px; outline: none;
    }
    input:focus { border-color: var(--accent-dark); }
    button, .btn {
      cursor: pointer; border: 0; border-radius: 12px; padding: 12px 16px;
      font-weight: 700; font-size: 14px; text-decoration: none; display: inline-flex;
      align-items: center; justify-content: center;
    }
    .btn-primary { background: var(--accent-dark); color: #fff; width: 100%; }
    .btn-soft { background: var(--accent); color: var(--text); }
    .box {
      background: #f5fcff; border: 1px dashed #7fd2e6; border-radius: 12px;
      padding: 14px; margin: 14px 0; font-family: ui-monospace, monospace; font-size: 16px;
      display: flex; justify-content: space-between; align-items: center; gap: 10px;
    }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; }
    .panel { border: 1px solid var(--border); border-radius: 14px; padding: 14px; background: #fcfeff; }
    .panel h3 { margin: 0 0 6px; font-size: 15px; }
    .msg { font-size: 13px; margin-top: 8px; min-height: 18px; color: var(--muted); }
    .err { color: #b91c1c; }
    .ok { color: #0f766e; }
  </style>
</head>
<body>
  <main class="card">${body}</main>
</body>
</html>`;
}

// Trang chủ web nhận key
app.get("/", (_req, res) => {
  res.send(layout("RealKid HUB — Key Portal", `
    <span class="badge">REALKID HUB</span>
    <h1>Cổng nhận Key Free &amp; Premium</h1>
    <p>Key Free có hiệu lực <b>36 giờ</b> sau khi vượt link. Key Premium mua xong vui lòng dùng lệnh <b>/redeem</b> trên Discord.</p>

    <div class="row">
      <input id="hwidInput" placeholder="Nhập HWID (tùy chọn, để khóa theo máy)" />
    </div>
    <button class="btn-primary" id="startFreeBtn">Lấy Key Free 36h (Qua Layma)</button>
    <div id="freeMsg" class="msg"></div>

    <div class="grid">
      <div class="panel">
        <h3>Key Free (36h)</h3>
        <p style="font-size:13px">Vượt link quảng cáo để nhận key tự động.</p>
      </div>
      <div class="panel">
        <h3>Key Premium</h3>
        <p style="font-size:13px">Redeem mã đơn bằng bot Discord để nhận key VIP.</p>
      </div>
    </div>

    <hr style="border:0;border-top:1px solid var(--border);margin:20px 0" />
    <h3 style="margin:0 0 8px;font-size:15px">Kiểm tra nhanh trạng thái Key</h3>
    <div class="row" style="margin-bottom:0">
      <input id="checkKeyInput" placeholder="FREE-... hoặc VIP-..." />
      <button class="btn-soft" id="checkBtn">Check</button>
    </div>
    <div id="checkMsg" class="msg"></div>

    <script>
      const startBtn = document.getElementById("startFreeBtn");
      const freeMsg = document.getElementById("freeMsg");
      startBtn.onclick = async () => {
        startBtn.disabled = true;
        freeMsg.className = "msg";
        freeMsg.textContent = "Đang tạo phiên...";
        try {
          const hwid = encodeURIComponent(document.getElementById("hwidInput").value.trim());
          const r = await fetch("/api/free/start?hwid=" + hwid);
          const data = await r.json();
          if (!data.redirectUrl) throw new Error("Không tạo được link.");
          window.location.href = data.redirectUrl;
        } catch (e) {
          freeMsg.className = "msg err";
          freeMsg.textContent = e.message || "Lỗi hệ thống.";
          startBtn.disabled = false;
        }
      };

      document.getElementById("checkBtn").onclick = async () => {
        const key = document.getElementById("checkKeyInput").value.trim();
        const out = document.getElementById("checkMsg");
        const r = await fetch("/api/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key })
        });
        const data = await r.json();
        out.className = "msg " + (data.valid ? "ok" : "err");
        if (!data.valid) {
          out.textContent = data.message || "Key không hợp lệ.";
        } else {
          const exp = new Date(data.expiresAt * 1000).toLocaleString("vi-VN");
          out.textContent = "Hợp lệ (" + data.tier.toUpperCase() + ") — Hết hạn: " + exp;
        }
      };
    </script>
  `));
});

// Tạo phiên lấy Key Free + link Layma
app.get("/api/free/start", (req, res) => {
  const hwid = String(req.query.hwid || "").trim();
  const state = crypto.randomBytes(16).toString("hex");

  pendingStates.set(state, {
    hwid,
    expiresAt: Date.now() + STATE_TTL_MS,
  });

  const callbackUrl = encodeURIComponent(`${BASE_URL}/api/free/callback?state=${state}`);
  const redirectUrl = `${LAYMA_PREFIX}${callbackUrl}`;

  res.json({ state, redirectUrl });
});

// Callback sau khi vượt Layma -> cấp Key Free 36h
app.get("/api/free/callback", (req, res) => {
  const state = String(req.query.state || "");
  const session = pendingStates.get(state);

  if (!session || Date.now() > session.expiresAt) {
    pendingStates.delete(state);
    return res.status(400).send(layout("Hết hạn", `
      <h1>Phiên không hợp lệ hoặc đã hết hạn</h1>
      <p>Vui lòng quay lại trang chủ để tạo link mới.</p>
      <a class="btn btn-soft" href="/">Về trang chủ</a>
    `));
  }

  pendingStates.delete(state);

  const key = genKey("FREE");
  const expiresAt = Date.now() + THIRTY_SIX_HOURS_MS;
  keysDb.set(key, {
    tier: "free",
    hwid: session.hwid || null,
    expiresAt,
  });

  res.send(layout("Key Free 36h", `
    <span class="badge">FREE KEY • 36H</span>
    <h1>Key Free của bạn đã sẵn sàng</h1>
    <p>Dán key này vào loader RealKid HUB trong game.</p>

    <div class="box">
      <span id="keyText">${escapeHtml(key)}</span>
      <button class="btn-soft" id="copyBtn">Copy</button>
    </div>

    <p>Thời gian còn lại: <b id="countdown">36:00:00</b></p>
    <a class="btn btn-soft" href="/">Về trang chủ</a>

    <script>
      const expiresAt = ${expiresAt};
      document.getElementById("copyBtn").onclick = async () => {
        await navigator.clipboard.writeText(document.getElementById("keyText").textContent);
        document.getElementById("copyBtn").textContent = "Đã copy";
      };
      function tick() {
        const diff = Math.max(0, expiresAt - Date.now());
        const h = String(Math.floor(diff / 3600000)).padStart(2, "0");
        const m = String(Math.floor((diff % 3600000) / 60000)).padStart(2, "0");
        const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, "0");
        document.getElementById("countdown").textContent = h + ":" + m + ":" + s;
      }
      tick();
      setInterval(tick, 1000);
    </script>
  `));
});

// Discord bot gọi để redeem mã mua -> Key Premium
app.post("/api/premium/redeem", (req, res) => {
  if (req.header("x-bot-secret") !== BOT_SECRET) {
    return res.status(401).json({ ok: false, message: "Unauthorized" });
  }
  const { voucher, discordUserId, hwid } = req.body || {};
  const item = vouchersDb.get(String(voucher || "").trim());
  if (!item) return res.status(404).json({ ok: false, message: "Mã mua không tồn tại." });
  if (item.used) return res.status(409).json({ ok: false, message: "Mã mua đã được sử dụng." });

  item.used = true;
  const key = genKey("VIP");
  const expiresAt = Date.now() + item.days * 24 * 60 * 60 * 1000;
  keysDb.set(key, {
    tier: "premium",
    hwid: hwid ? String(hwid).trim() : null,
    expiresAt,
    redeemedBy: String(discordUserId || ""),
  });

  res.json({ ok: true, key, tier: "premium", expiresAt });
});

// Loader Lua gọi để verify key
app.post("/api/verify", (req, res) => {
  const { key, hwid } = req.body || {};
  const entry = keysDb.get(String(key || "").trim());
  if (!entry) return res.json({ valid: false, message: "Key không tồn tại." });
  if (Date.now() > entry.expiresAt) return res.json({ valid: false, message: "Key đã hết hạn." });
  if (entry.hwid && hwid && entry.hwid !== String(hwid)) {
    return res.json({ valid: false, message: "Key không khớp HWID." });
  }
  res.json({
    valid: true,
    tier: entry.tier,
    expiresAt: Math.floor(entry.expiresAt / 1000),
    message: `Hợp lệ (${entry.tier.toUpperCase()}).`,
  });
});

app.listen(PORT, () => console.log(`Web running at ${BASE_URL}`));

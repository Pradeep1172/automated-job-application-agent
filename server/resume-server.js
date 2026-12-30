const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const { resolveCareerEmail } = require("./career-extractor");

const PORT = Number(process.env.RESUME_SERVER_PORT || 5679);
const HOST = "127.0.0.1";
const TOKEN = process.env.RESUME_ACCESS_TOKEN || "LOCAL_RESUME_TOKEN";
const LIVE_RECRUITER_SEND_ENABLED = process.env.LIVE_RECRUITER_SEND_ENABLED === "true";
const STATIC_STAGE2_ARMED = process.env.STAGE2_DISPATCH_ARMED === "true";
const ARM_TTL_MS = Number(process.env.STAGE2_ARM_TTL_MS || 5 * 60 * 1000);
const SAFE_INBOX_EMAIL = process.env.SAFE_INBOX_EMAIL || "your-email@example.com";
const N8N_WEBHOOK_BASE = (process.env.N8N_APPROVAL_WEBHOOK_BASE || "http://localhost:5678/webhook").replace(/\/+$/, "");
const MAX_APPROVED_PER_EXECUTION = 2;
const DEFAULT_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;

const DATA_DIR = process.env.APPROVAL_DATA_DIR || path.join(__dirname, "..", "data");
const STORE_PATH = process.env.APPROVAL_STORE_PATH || path.join(DATA_DIR, "approval-store.json");
const HMAC_KEY_PATH = process.env.APPROVAL_HMAC_KEY_PATH || path.join(DATA_DIR, "approval-hmac.key");

const RESUME_FILENAME = process.env.RESUME_FILENAME || "resume.pdf";
const CANDIDATE_PATHS = [
  process.env.RESUME_PDF_PATH,
  path.join(__dirname, "..", RESUME_FILENAME),
  path.join(__dirname, "..", "resume", RESUME_FILENAME),
].filter(Boolean);

function getHmacSecret() {
  if (process.env.APPROVAL_HMAC_SECRET) return process.env.APPROVAL_HMAC_SECRET;
  fs.mkdirSync(path.dirname(HMAC_KEY_PATH), { recursive: true });
  if (fs.existsSync(HMAC_KEY_PATH)) {
    const existing = fs.readFileSync(HMAC_KEY_PATH, "utf8").trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(HMAC_KEY_PATH, generated, { mode: 0o600 });
  return generated;
}

const HMAC_SECRET = getHmacSecret();

function findPdf() {
  for (const p of CANDIDATE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function loadStore(storePath = STORE_PATH) {
  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
      return {
        records: parsed && typeof parsed.records === "object" && parsed.records !== null ? parsed.records : {},
        appliedHistory: Array.isArray(parsed && parsed.appliedHistory) ? parsed.appliedHistory : [],
      };
    }
  } catch (e) {}
  return { records: {}, appliedHistory: [] };
}

function saveStore(store, storePath = STORE_PATH) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmpPath, storePath);
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeErrorText(value) {
  return String(value || "")
    .replace(/apify_api_[A-Za-z0-9_-]+/g, "[REDACTED_APIFY_TOKEN]")
    .replace(/gsk_[A-Za-z0-9_-]+/g, "[REDACTED_GROQ_KEY]")
    .replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_OAUTH_TOKEN]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]")
    .slice(0, 500);
}

function signAction(approvalId, executionId, action, expiresAt) {
  const payload = `${approvalId}|${executionId}|${action}|${expiresAt}`;
  return crypto.createHmac("sha256", HMAC_SECRET).update(payload).digest("hex");
}

function verifyActionSig(record, action, providedSig) {
  if (!record || !providedSig || (action !== "approve" && action !== "reject")) return false;
  const expected = signAction(record.approvalId, record.executionId, action, record.expiresAt);
  const bufA = Buffer.from(String(providedSig), "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normEmail(v) {
  return String(v || "").trim().toLowerCase();
}

function normKey(v) {
  return String(v || "").trim().toLowerCase();
}

function isValidRecruiterEmail(email) {
  const cleanEmail = String(email || "").trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) &&
    !/^(no-?reply|donotreply|do-not-reply)@/i.test(cleanEmail) &&
    !cleanEmail.toLowerCase().endsWith(".invalid");
}

function formatIst(ts) {
  return new Date(ts).toLocaleString("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }) + " IST";
}

function findAppliedMatch(store, record) {
  const rEmail = normEmail(record.recruiterEmail);
  const rDedupe = normKey(record.dedupeKey);
  const rUrl = normKey(record.jobUrl);
  return store.appliedHistory.find((entry) => {
    if (rEmail && normEmail(entry.recruiterEmail) === rEmail) return true;
    if (rDedupe && entry.dedupeKey && normKey(entry.dedupeKey) === rDedupe) return true;
    if (rUrl && entry.jobUrl && normKey(entry.jobUrl) === rUrl) return true;
    return false;
  }) || null;
}

function countApprovedInExecution(store, executionId) {
  const execStr = String(executionId || "");
  if (!execStr) return 0;
  return Object.values(store.records).filter(
    (r) => r.executionId === execStr && (r.status === "sent" || r.status === "approved_sending")
  ).length;
}

function buildPreviewEmailHtml(rec) {
  const expiresStr = new Date(rec.expiresAt).toLocaleString("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }) + " IST";

  const isManualReview = rec.eligibilityStatus === "manual_review_required";
  const statusBadge = rec.alreadyApplied
    ? `<span style="background:#fff3cd;color:#856404;padding:3px 8px;border-radius:4px;font-weight:bold;">DUPLICATE DETECTED (Already Applied)</span>`
    : isManualReview
      ? `<span style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;padding:3px 8px;border-radius:4px;font-weight:bold;">MANUAL REVIEW REQUIRED — VERIFY ELIGIBILITY</span>`
      : `<span style="background:#e8f4fd;color:#0c5460;padding:3px 8px;border-radius:4px;font-weight:bold;">PENDING HUMAN APPROVAL</span>`;

  const actionNote = LIVE_RECRUITER_SEND_ENABLED
    ? "LIVE MODE: Confirming approval on the next page will email the recruiter listed below."
    : `SAFE INBOX MODE ACTIVE: Confirming approval on the next page will dispatch only a Safe Inbox test email to ${SAFE_INBOX_EMAIL} (LIVE_RECRUITER_SEND_ENABLED=false).`;

  const emailSourceNote = rec.emailSource === "career_page" && rec.careerSourceUrl
    ? ` <span style="color:#6b7280;font-size:12px;">(from official page: <a href="${escapeHtml(rec.careerSourceUrl)}">${escapeHtml(rec.careerSourceUrl)}</a>)</span>`
    : "";

  return `
<div style="font-family: Arial, Helvetica, sans-serif; max-width: 720px; margin: 0 auto; color: #222222;">
  <div style="background: #f8f9fa; border: 1px solid #d0d7de; border-radius: 8px; padding: 18px; margin-bottom: 20px;">
    <h2 style="margin: 0 0 10px 0; font-size: 18px; color: #111827;">Job Application Preview — Human Approval Required</h2>
    <p style="margin: 0 0 12px 0; font-size: 13px; color: #4b5563;">${statusBadge} &nbsp; <span style="color:#6b7280;">Exec #${escapeHtml(rec.executionId)} | Max 2 approved sends per run</span></p>
    <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
      <tr><td style="padding: 5px 8px; font-weight: bold; width: 170px; color: #374151;">Company:</td><td style="padding: 5px 8px;">${escapeHtml(rec.company || "Not specified in post")}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Job Title:</td><td style="padding: 5px 8px;">${escapeHtml(rec.jobTitle)}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Recruiter Email:</td><td style="padding: 5px 8px;">${escapeHtml(rec.recruiterEmail)}${emailSourceNote}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Job URL:</td><td style="padding: 5px 8px;"><a href="${escapeHtml(rec.jobUrl)}">${escapeHtml(rec.jobUrl)}</a></td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Eligibility Assessment:</td><td style="padding: 5px 8px;"><strong>${escapeHtml(rec.eligibilityStatus)}</strong> — ${escapeHtml(rec.eligibilitySummary)}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Email Subject:</td><td style="padding: 5px 8px;">${escapeHtml(rec.emailSubject)}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Resume Attachment:</td><td style="padding: 5px 8px;">${escapeHtml(rec.attachmentStatus)}</td></tr>
      <tr><td style="padding: 5px 8px; font-weight: bold; color: #374151;">Approval Expires:</td><td style="padding: 5px 8px;">${escapeHtml(expiresStr)}</td></tr>
    </table>
    <div style="margin-top: 16px;">
      <a href="${escapeHtml(rec.approvePageUrl)}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px;margin-right:10px;">Approve &amp; Send</a>
      <a href="${escapeHtml(rec.rejectPageUrl)}" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px;">Reject Application</a>
    </div>
    <p style="margin: 12px 0 0 0; font-size: 12px; color: #6b7280;">Links open a confirmation page requiring explicit POST confirmation. ${escapeHtml(actionNote)}</p>
  </div>
  <div style="border: 1px solid #e5e7eb; border-radius: 8px; padding: 18px; background: #ffffff;">
    <div style="font-size: 12px; font-weight: bold; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; margin-bottom: 12px;">Email Body Preview</div>
    ${rec.emailHtmlBody}
  </div>
</div>`.trim();
}

function buildStep1ReviewFormHtml(rec, actionPostUrl) {
  const recEmail = String(rec.recruiterEmail || "").trim();
  return `<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;padding:12px;border-radius:6px;margin-top:16px;">
      <strong>Review Mode (Locked):</strong> Stage 2 live dispatch is locked by default. Review all application details above, then click <strong>Approve Application (Arm for 5 Minutes)</strong> to unlock final dispatch for this application only, or click <strong>Reject Application</strong> without arming.
    </div>
    <form id="approval-form" method="POST" action="${escapeHtml(actionPostUrl)}" style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
      <input type="hidden" name="id" value="${escapeHtml(rec.approvalId)}">
      <input type="hidden" name="action" value="arm">
      <input type="hidden" name="sig" value="${escapeHtml(rec.approveSig)}">
      <input type="hidden" name="expectedRecruiterEmail" value="${escapeHtml(recEmail)}">
      <button id="approval-submit-btn" type="submit" style="background:#2563eb;color:#fff;border:none;padding:12px 20px;font-size:15px;font-weight:bold;border-radius:6px;cursor:pointer;">
        Approve Application (Arm for 5 Minutes)
      </button>
      <button id="approval-reject-btn" type="button" data-override-action="reject" data-override-sig="${escapeHtml(rec.rejectSig)}" style="background:#dc2626;color:#fff;border:none;padding:12px 20px;font-size:15px;font-weight:bold;border-radius:6px;cursor:pointer;">
        Reject Application
      </button>
    </form>`;
}

function buildStep2ConfirmFormHtml(rec, actionPostUrl, armedExpiresAt = 0, isReject = false) {
  const recEmail = String(rec.recruiterEmail || "").trim();
  const isApprove = !isReject;
  const armedBanner = isApprove && armedExpiresAt
    ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:12px;border-radius:6px;margin-top:16px;margin-bottom:14px;">
        <strong>Armed for This Application Only:</strong> Stage 2 is unlocked exclusively for approval ID <code>${escapeHtml(rec.approvalId)}</code> until <strong>${escapeHtml(formatIst(armedExpiresAt))}</strong>. Tick the confirmation box and click <strong>Confirm Approve &amp; Dispatch</strong> to send.
      </div>`
    : "";
  return `${armedBanner}<form id="approval-form" method="POST" action="${escapeHtml(actionPostUrl)}" style="margin-top:14px;">
      <input type="hidden" name="id" value="${escapeHtml(rec.approvalId)}">
      <input type="hidden" name="action" value="${escapeHtml(isApprove ? "approve" : "reject")}">
      <input type="hidden" name="sig" value="${escapeHtml(isApprove ? rec.approveSig : rec.rejectSig)}">
      <input type="hidden" name="expectedRecruiterEmail" value="${escapeHtml(recEmail)}">
      ${isApprove ? `
      <div style="background:#fefce8;border:1px solid #fde047;border-radius:6px;padding:12px;margin-bottom:14px;">
        <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;font-size:14px;color:#111827;">
          <input id="confirm-send-checkbox" type="checkbox" style="margin-top:3px;width:16px;height:16px;">
          <span>I confirm that I want to send this application to <strong>${escapeHtml(recEmail)}</strong>.</span>
        </label>
      </div>
      ` : ""}
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button id="approval-submit-btn" type="submit" ${isApprove ? "disabled" : ""} style="background:${isApprove ? "#16a34a" : "#dc2626"};color:#fff;border:none;padding:12px 22px;font-size:15px;font-weight:bold;border-radius:6px;${isApprove ? "opacity:0.5;cursor:not-allowed;" : "cursor:pointer;"}">
          ${isApprove ? "Confirm Approve &amp; Dispatch" : "Confirm Reject Application"}
        </button>
        ${isApprove && rec.rejectSig ? `<button id="approval-reject-btn" type="button" data-override-action="reject" data-override-sig="${escapeHtml(rec.rejectSig)}" style="background:#dc2626;color:#fff;border:none;padding:12px 20px;font-size:15px;font-weight:bold;border-radius:6px;cursor:pointer;">Reject Application</button>` : ""}
      </div>
    </form>`;
}

function buildConfirmationPageHtml({ rec, action, validSig, isExpired, execCount, duplicateMatch, armedForRecord = false, armedOtherId = null, armedExpiresAt = 0, emailValid = true, pdfPresent = true }) {
  const isApprove = action === "approve";
  const title = isApprove
    ? (armedForRecord ? "Confirm Application Approval" : "Review Application Approval")
    : "Confirm Application Rejection";
  const remaining = Math.max(0, MAX_APPROVED_PER_EXECUTION - execCount);
  let blockReason = "";
  if (!validSig) blockReason = "Invalid or missing approval signature.";
  else if (!rec) blockReason = "Approval record was not found.";
  else if (rec.status !== "pending") blockReason = `This request has already been processed (status: ${rec.status}).`;
  else if (isExpired) blockReason = "This approval link has expired and can no longer be executed.";
  else if (isApprove && !emailValid) blockReason = "Recruiter email failed safety validation.";
  else if (isApprove && !pdfPresent) blockReason = "Resume attachment could not be verified on disk.";
  else if (isApprove && duplicateMatch) blockReason = `Duplicate prevented: an application was already sent for ${duplicateMatch.recruiterEmail || duplicateMatch.jobUrl}.`;
  else if (isApprove && execCount >= MAX_APPROVED_PER_EXECUTION) blockReason = `Execution cap reached (${execCount}/${MAX_APPROVED_PER_EXECUTION} approved applications already sent in execution #${rec.executionId}).`;
  else if (isApprove && !armedForRecord && armedOtherId) {
    blockReason = `Stage 2 is currently armed only for a different approval ID (${armedOtherId}). Wait for it to finish or expire before arming this pending approval.`;
  }

  const actionPostUrl = `${N8N_WEBHOOK_BASE}/job-approval-confirm`;
  let stageHtml = "";
  if (blockReason) {
    stageHtml = `<div id="approval-result" style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:12px;border-radius:6px;margin-top:16px;"><strong>Action Blocked:</strong> ${escapeHtml(blockReason)}</div>`;
  } else if (!isApprove) {
    stageHtml = buildStep2ConfirmFormHtml(rec, actionPostUrl, 0, true);
  } else if (armedForRecord) {
    stageHtml = buildStep2ConfirmFormHtml(rec, actionPostUrl, armedExpiresAt, false);
  } else {
    stageHtml = buildStep1ReviewFormHtml(rec, actionPostUrl);
  }

  const interactiveScript = blockReason ? "" : `
      <script>
        (function () {
          function syncCheckboxState() {
            var cb = document.getElementById("confirm-send-checkbox");
            var btn = document.getElementById("approval-submit-btn");
            if (cb && btn) {
              var ok = Boolean(cb.checked);
              btn.disabled = !ok;
              btn.style.opacity = ok ? "1" : "0.5";
              btn.style.cursor = ok ? "pointer" : "not-allowed";
            }
          }

          async function submitDecision(form, actionOverride, sigOverride) {
            var container = document.getElementById("approval-stage-container");
            var submitBtn = document.getElementById("approval-submit-btn");
            var rejectBtn = document.getElementById("approval-reject-btn");
            var cb = document.getElementById("confirm-send-checkbox");
            var effectiveAction = actionOverride || form.querySelector('input[name="action"]').value;
            if (effectiveAction === "approve" && cb && !cb.checked) return;

            if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Processing..."; }
            if (rejectBtn) { rejectBtn.disabled = true; }
            try {
              var postUrl = form.getAttribute("action");
              var payload = {
                id: form.querySelector('input[name="id"]').value,
                action: effectiveAction,
                sig: sigOverride || form.querySelector('input[name="sig"]').value,
                expectedRecruiterEmail: form.querySelector('input[name="expectedRecruiterEmail"]').value,
                confirmedCheckbox: effectiveAction === "approve" && cb ? Boolean(cb.checked) : false
              };
              var resp = await fetch(postUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
              });
              var html = await resp.text();
              if (container) {
                container.innerHTML = '<div id="approval-result" style="background:#f8fafc;border:1px solid #cbd5e1;padding:14px;border-radius:6px;margin-top:16px;">' + html + '</div>';
              }
              syncCheckboxState();
            } catch (err) {
              if (submitBtn) {
                submitBtn.disabled = (effectiveAction === "approve" && cb) ? !cb.checked : false;
                submitBtn.textContent = "Retry";
              }
              if (rejectBtn) { rejectBtn.disabled = false; }
              var errBox = document.getElementById("approval-error-box");
              if (errBox) {
                errBox.innerHTML = '<div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:12px;border-radius:6px;margin-top:12px;">Request failed: ' + String(err) + '</div>';
              }
            }
          }

          document.addEventListener("change", function (ev) {
            if (ev.target && ev.target.id === "confirm-send-checkbox") {
              syncCheckboxState();
            }
          });

          document.addEventListener("click", function (ev) {
            var btn = ev.target && ev.target.closest ? ev.target.closest("#approval-reject-btn") : null;
            if (!btn) return;
            var form = document.getElementById("approval-form");
            if (!form) return;
            ev.preventDefault();
            submitDecision(form, btn.getAttribute("data-override-action") || "reject", btn.getAttribute("data-override-sig") || "");
          });

          document.addEventListener("submit", function (ev) {
            if (!ev.target || ev.target.id !== "approval-form") return;
            ev.preventDefault();
            submitDecision(ev.target, null, null);
          });

          syncCheckboxState();
        })();
      </script>`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#f3f4f6;padding:24px;color:#111827;">
  <div style="max-width:720px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:24px;">
    <h2 style="margin-top:0;">${escapeHtml(title)}</h2>
    ${rec ? `
    <p><strong>Company:</strong> ${escapeHtml(rec.company || "Not specified in post")}<br>
    <strong>Job Title:</strong> ${escapeHtml(rec.jobTitle)}<br>
    <strong>Intended Recruiter:</strong> ${escapeHtml(rec.recruiterEmail)}<br>
    <strong>Subject:</strong> ${escapeHtml(rec.emailSubject)}<br>
    <strong>Resume:</strong> ${escapeHtml(rec.attachmentStatus)}<br>
    <strong>Current Status:</strong> ${escapeHtml(rec.status)} | <strong>Execution Cap Remaining:</strong> ${remaining} / ${MAX_APPROVED_PER_EXECUTION}<br>
    <strong>Delivery Mode:</strong> ${LIVE_RECRUITER_SEND_ENABLED ? "LIVE RECRUITER MODE" : `SAFE INBOX MODE (routes only to ${escapeHtml(SAFE_INBOX_EMAIL)})`}</p>
    <div style="border:1px solid #e5e7eb;border-radius:6px;padding:14px;background:#f9fafb;">${rec.emailHtmlBody}</div>
    ` : ""}
    <div id="approval-stage-container">${stageHtml}</div>
    <div id="approval-error-box"></div>
    ${interactiveScript}
  </div>
</body></html>`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function createApprovalServer(options = {}) {
  const activeStorePath = options.storePath || STORE_PATH;
  const activeToken = options.token || TOKEN;
  const activeArmTtlMs = Number.isFinite(Number(options.armTtlMs)) ? Number(options.armTtlMs) : ARM_TTL_MS;
  const staticStage2Armed = typeof options.staticStage2Armed === "boolean" ? options.staticStage2Armed : STATIC_STAGE2_ARMED;

  // In-memory single-application arming lock; always defaults to LOCKED on server startup/restart.
  let singleShotArm = {
    approvalId: null,
    armedAt: 0,
    expiresAt: 0,
  };

  function disarmStage2() {
    singleShotArm = { approvalId: null, armedAt: 0, expiresAt: 0 };
  }

  function refreshArmWindow(now = Date.now()) {
    if (singleShotArm.approvalId && now > singleShotArm.expiresAt) {
      disarmStage2();
    }
  }

  function isDispatchArmedFor(approvalId = null, now = Date.now()) {
    refreshArmWindow(now);
    if (staticStage2Armed) return true;
    if (!singleShotArm.approvalId || now > singleShotArm.expiresAt) return false;
    return approvalId ? singleShotArm.approvalId === approvalId : true;
  }

  function getArmedConflictId(targetId = null, now = Date.now()) {
    refreshArmWindow(now);
    if (!singleShotArm.approvalId || now > singleShotArm.expiresAt) return null;
    if (targetId && singleShotArm.approvalId === targetId) return null;
    return singleShotArm.approvalId;
  }

  function validateRecordEligibilityForArm(store, rec, now = Date.now()) {
    if (rec.status !== "pending") {
      return { ok: false, httpStatus: 409, decision: "already_decided", error: `Cannot arm record in status '${rec.status}'` };
    }
    if (now > rec.expiresAt) {
      return { ok: false, httpStatus: 400, decision: "expired", error: "Approval record has expired" };
    }
    if (!isValidRecruiterEmail(rec.recruiterEmail)) {
      return { ok: false, httpStatus: 400, decision: "invalid_recruiter_email", error: "Recruiter email failed validation" };
    }
    if (!findPdf()) {
      return { ok: false, httpStatus: 400, decision: "missing_resume_pdf", error: "Resume PDF not found on disk" };
    }
    if (findAppliedMatch(store, rec)) {
      return { ok: false, httpStatus: 409, decision: "duplicate_blocked", error: "Duplicate blocked: already present in appliedHistory" };
    }
    const execCount = countApprovedInExecution(store, rec.executionId);
    if (execCount >= MAX_APPROVED_PER_EXECUTION) {
      return { ok: false, httpStatus: 409, decision: "cap_exceeded", error: `Execution cap reached (${execCount}/${MAX_APPROVED_PER_EXECUTION})` };
    }
    const conflictId = getArmedConflictId(rec.approvalId, now);
    if (conflictId) {
      return {
        ok: false,
        httpStatus: 409,
        decision: "arm_conflict",
        armedApprovalId: conflictId,
        error: `Concurrent arm conflict: approval ${conflictId} is currently armed`,
      };
    }
    return { ok: true, execCount };
  }

  function isAuthorizedReq(req) {
    return (req.headers["authorization"] || "") === `Bearer ${activeToken}`;
  }

  return http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  const route = parsedUrl.pathname;

  if (req.method === "GET" && route === "/health") {
    const now = Date.now();
    refreshArmWindow(now);
    const pdfPath = findPdf();
    const stat = pdfPath ? fs.statSync(pdfPath) : null;
    return sendJson(res, 200, {
      ok: true,
      pdfFound: Boolean(pdfPath),
      pdfBytes: stat ? stat.size : 0,
      liveRecruiterSendEnabled: LIVE_RECRUITER_SEND_ENABLED,
      stage2DispatchArmed: isDispatchArmedFor(null, now),
      armedApprovalId: singleShotArm.approvalId,
      armedExpiresAt: singleShotArm.expiresAt || null,
      maxApprovedPerExecution: MAX_APPROVED_PER_EXECUTION,
    });
  }

  // Require Bearer auth for all non-health endpoints
  if (!isAuthorizedReq(req)) {
    return sendJson(res, 401, { error: "Unauthorized" });
  }

  if (req.method === "GET" && route === "/resume") {
    const pdfPath = findPdf();
    if (!pdfPath) {
      return sendJson(res, 404, { error: "Resume PDF not found" });
    }
    const stat = fs.statSync(pdfPath);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": stat.size,
      "Content-Disposition": `attachment; filename="${path.basename(pdfPath)}"`,
      "Cache-Control": "no-store",
    });
    fs.createReadStream(pdfPath).pipe(res);
    return;
  }

  if (req.method === "GET" && route === "/approval/stats") {
    const now = Date.now();
    refreshArmWindow(now);
    const store = loadStore(activeStorePath);
    const counts = {};
    for (const r of Object.values(store.records)) {
      counts[r.status] = (counts[r.status] || 0) + 1;
    }
    return sendJson(res, 200, {
      totalRecords: Object.keys(store.records).length,
      statusCounts: counts,
      appliedHistoryCount: store.appliedHistory.length,
      liveRecruiterSendEnabled: LIVE_RECRUITER_SEND_ENABLED,
      stage2DispatchArmed: isDispatchArmedFor(null, now),
      armedApprovalId: singleShotArm.approvalId,
      maxApprovedPerExecution: MAX_APPROVED_PER_EXECUTION,
      records: store.records,
      appliedHistory: store.appliedHistory,
    });
  }

  if (req.method === "GET" && route === "/approval/prefilter-state") {
    const store = loadStore(activeStorePath);
    const now = Date.now();
    const uniq = (arr) => [...new Set(arr.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean))];
    const activePending = Object.values(store.records || {}).filter(
      (r) => r && (r.status === "pending" || r.status === "approved_sending") && (!r.expiresAt || now <= Number(r.expiresAt))
    );
    let processedHashes = [];
    const homeDir = process.env.USERPROFILE || process.env.HOME || "";
    const n8nDbPath = process.env.N8N_DB_PATH || (homeDir ? path.join(homeDir, ".n8n", "database.sqlite") : "");
    try {
      if (n8nDbPath && fs.existsSync(n8nDbPath)) {
        const db = new DatabaseSync(n8nDbPath, { readOnly: true });
        try {
          const row = db.prepare("SELECT value FROM processed_data WHERE workflowId = ?").get("sMfxaqvViyAZWzrl");
          if (row && row.value) {
            const parsed = JSON.parse(row.value);
            if (Array.isArray(parsed && parsed.data)) {
              processedHashes = parsed.data;
            }
          }
        } finally {
          db.close();
        }
      }
    } catch (e) {}

    return sendJson(res, 200, {
      ok: true,
      appliedEmails: uniq((store.appliedHistory || []).map((h) => h.recruiterEmail)),
      appliedUrls: uniq((store.appliedHistory || []).map((h) => h.jobUrl)),
      appliedDedupeKeys: uniq((store.appliedHistory || []).map((h) => h.dedupeKey)),
      pendingEmails: uniq(activePending.map((r) => r.recruiterEmail)),
      pendingUrls: uniq(activePending.map((r) => r.jobUrl)),
      pendingDedupeKeys: uniq(activePending.map((r) => r.dedupeKey)),
      processedHashes,
    });
  }

  if (req.method === "POST" && route === "/career-email/resolve") {
    try {
      const body = await readJsonBody(req);
      const resolved = await resolveCareerEmail({
        skipLookup: Boolean(body.skipLookup),
        candidateUrls: Array.isArray(body.candidateUrls) ? body.candidateUrls : [],
        company: String(body.company || ""),
        jobTitle: String(body.jobTitle || ""),
      });
      return sendJson(res, 200, { ok: true, ...resolved });
    } catch (e) {
      return sendJson(res, 400, { ok: false, status: "error", email: "", error: e.message });
    }
  }

  if (req.method === "POST" && route === "/approval/arm") {
    try {
      const body = await readJsonBody(req);
      const targetId = String(body.id || body.approvalId || "").trim();
      if (!targetId) {
        return sendJson(res, 400, { ok: false, armed: false, error: "approvalId is required" });
      }
      const store = loadStore(activeStorePath);
      const rec = store.records[targetId] || null;
      if (!rec) {
        return sendJson(res, 404, { ok: false, armed: false, error: "Approval record not found" });
      }
      const now = Date.now();
      const check = validateRecordEligibilityForArm(store, rec, now);
      if (!check.ok) {
        return sendJson(res, check.httpStatus, {
          ok: false,
          armed: false,
          decision: check.decision,
          armedApprovalId: check.armedApprovalId || singleShotArm.approvalId || null,
          error: check.error,
        });
      }

      singleShotArm = {
        approvalId: rec.approvalId,
        armedAt: now,
        expiresAt: now + activeArmTtlMs,
      };
      return sendJson(res, 200, {
        ok: true,
        armed: true,
        stage2DispatchArmed: true,
        approvalId: rec.approvalId,
        executionId: rec.executionId,
        company: rec.company,
        jobTitle: rec.jobTitle,
        recruiterEmail: rec.recruiterEmail,
        armedAtIso: new Date(singleShotArm.armedAt).toISOString(),
        expiresAt: singleShotArm.expiresAt,
        expiresIso: new Date(singleShotArm.expiresAt).toISOString(),
      });
    } catch (e) {
      return sendJson(res, 400, { ok: false, armed: false, error: e.message });
    }
  }

  if (req.method === "POST" && route === "/approval/register") {
    try {
      const body = await readJsonBody(req);
      const pdfPath = findPdf();
      const pdfBytes = pdfPath ? fs.statSync(pdfPath).size : 0;
      const approvalId = crypto.randomUUID();
      const executionId = String(body.executionId || `exec-${Date.now()}`);
      const now = Date.now();
      const ttlSecRaw = Number(body.ttlSeconds);
      const ttlSec = Number.isFinite(ttlSecRaw) && ttlSecRaw >= 1 && ttlSecRaw <= MAX_TTL_SECONDS
        ? ttlSecRaw
        : DEFAULT_TTL_SECONDS;
      const expiresAt = now + Math.round(ttlSec * 1000);

      const store = loadStore(activeStorePath);
      const approveSig = signAction(approvalId, executionId, "approve", expiresAt);
      const rejectSig = signAction(approvalId, executionId, "reject", expiresAt);

      const eligSummaryParts = [];
      if (body.experienceRequirement) eligSummaryParts.push(`Exp: ${body.experienceRequirement}`);
      if (body.locationDetected) eligSummaryParts.push(`Location: ${body.locationDetected}`);
      if (body.eligibilityReasons) eligSummaryParts.push(String(body.eligibilityReasons));

      const rec = {
        approvalId,
        executionId,
        branch: String(body.branch || ""),
        company: String(body.company || "Not specified in post"),
        jobTitle: String(body.jobTitle || "Software Engineer"),
        recruiterEmail: String(body.recruiterEmail || "").trim(),
        jobUrl: String(body.jobUrl || "").trim(),
        dedupeKey: String(body.dedupeKey || body.jobUrl || body.recruiterEmail || approvalId),
        eligibilityStatus: String(body.eligibilityStatus || "clear_fresher_fit"),
        eligibilitySummary: eligSummaryParts.join(" | ") || "Passed 2027 fresher / India-remote filter",
        emailSource: String(body.emailSource || "post_inline"),
        careerSourceUrl: String(body.careerSourceUrl || ""),
        emailSubject: String(body.emailSubject || ""),
        emailHtmlBody: String(body.emailHtmlBody || ""),
        emailPlainBody: String(body.emailPlainBody || ""),
        attachmentStatus: pdfPath
          ? `${path.basename(pdfPath)} verified (${pdfBytes.toLocaleString("en-US")} bytes)`
          : "MISSING_PDF",
        pdfFound: Boolean(pdfPath),
        status: "pending",
        createdAt: new Date(now).toISOString(),
        expiresAt,
        approveSig,
        rejectSig,
        approvePageUrl: `${N8N_WEBHOOK_BASE}/job-approval?id=${encodeURIComponent(approvalId)}&action=approve&sig=${encodeURIComponent(approveSig)}`,
        rejectPageUrl: `${N8N_WEBHOOK_BASE}/job-approval?id=${encodeURIComponent(approvalId)}&action=reject&sig=${encodeURIComponent(rejectSig)}`,
      };

      const dupMatch = findAppliedMatch(store, rec);
      rec.alreadyApplied = Boolean(dupMatch);

      store.records[approvalId] = rec;
      saveStore(store, activeStorePath);

      const subjectTag = rec.eligibilityStatus === "manual_review_required"
        ? "[MANUAL REVIEW - APPROVAL REQUIRED]"
        : "[APPROVAL REQUIRED]";
      const previewSubject = `${subjectTag} ${rec.jobTitle}${rec.company && rec.company !== "Not specified in post" ? " at " + rec.company : ""} | Intended: ${rec.recruiterEmail}`;
      const previewHtml = buildPreviewEmailHtml(rec);

      return sendJson(res, 200, {
        approvalId,
        executionId,
        status: rec.status,
        expiresAt: rec.expiresAt,
        expiresIso: new Date(rec.expiresAt).toISOString(),
        attachmentStatus: rec.attachmentStatus,
        alreadyApplied: rec.alreadyApplied,
        approvePageUrl: rec.approvePageUrl,
        rejectPageUrl: rec.rejectPageUrl,
        previewSubject,
        previewHtml,
        JobType: String(body.jobType || "Full Stack Developer"),
      });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // Strictly READ-ONLY inspect for GET confirmation page
  if (req.method === "GET" && route === "/approval/inspect") {
    const id = parsedUrl.searchParams.get("id") || "";
    const action = parsedUrl.searchParams.get("action") || "";
    const sig = parsedUrl.searchParams.get("sig") || "";
    const now = Date.now();
    refreshArmWindow(now);
    const store = loadStore(activeStorePath);
    const rec = store.records[id] || null;
    const validSig = verifyActionSig(rec, action, sig);
    const isExpired = rec ? now > rec.expiresAt : false;
    const execCount = rec ? countApprovedInExecution(store, rec.executionId) : 0;
    const dupMatch = rec ? findAppliedMatch(store, rec) : null;
    const emailValid = rec ? isValidRecruiterEmail(rec.recruiterEmail) : false;
    const pdfPresent = Boolean(findPdf());
    const armedForRecord = rec ? isDispatchArmedFor(rec.approvalId, now) : isDispatchArmedFor(null, now);
    const armedOtherId = getArmedConflictId(rec ? rec.approvalId : null, now);
    const armedExpiresAt = armedForRecord ? singleShotArm.expiresAt : 0;
    const canArm = Boolean(
      validSig &&
      rec &&
      rec.status === "pending" &&
      !isExpired &&
      action === "approve" &&
      !armedForRecord &&
      !armedOtherId &&
      !dupMatch &&
      emailValid &&
      pdfPresent &&
      execCount < MAX_APPROVED_PER_EXECUTION
    );
    const canConfirm = Boolean(
      validSig &&
      rec &&
      rec.status === "pending" &&
      !isExpired &&
      (action === "reject" || (action === "approve" && armedForRecord && !dupMatch && emailValid && pdfPresent && execCount < MAX_APPROVED_PER_EXECUTION))
    );

    const confirmationHtml = buildConfirmationPageHtml({
      rec: validSig ? rec : null,
      action: action === "reject" ? "reject" : "approve",
      validSig,
      isExpired,
      execCount,
      duplicateMatch: dupMatch,
      armedForRecord,
      armedOtherId,
      armedExpiresAt,
      emailValid,
      pdfPresent,
    });

    return sendJson(res, 200, {
      validSig,
      found: Boolean(rec),
      reviewMode: Boolean(action === "approve" && validSig && !armedForRecord),
      canArm,
      canConfirm,
      stage2DispatchArmed: armedForRecord,
      armedApprovalId: singleShotArm.approvalId,
      currentStatus: rec ? rec.status : "not_found",
      isExpired,
      execApprovedCount: execCount,
      maxApprovedPerExecution: MAX_APPROVED_PER_EXECUTION,
      duplicateBlocked: Boolean(dupMatch),
      confirmationHtml,
    });
  }

  // POST-only atomic decision gate
  if (req.method === "POST" && route === "/approval/decide") {
    try {
      const body = await readJsonBody(req);
      const id = String(body.id || "");
      const action = String(body.action || "");
      const sig = String(body.sig || "");

      const store = loadStore(activeStorePath);
      const rec = store.records[id] || null;
      if (!rec) {
        return sendJson(res, 404, {
          allowed: false,
          decision: "not_found",
          resultHtml: "<h3>Approval Not Found</h3><p>The requested approval record does not exist.</p>",
        });
      }

      if (action !== "approve" && action !== "reject" && action !== "arm") {
        return sendJson(res, 403, {
          allowed: false,
          decision: "invalid_signature",
          resultHtml: "<h3>Invalid Approval Action</h3><p>Unsupported approval action. Email was NOT sent.</p>",
        });
      }

      const sigAction = action === "arm" ? "approve" : action;
      if (!verifyActionSig(rec, sigAction, sig)) {
        return sendJson(res, 403, {
          allowed: false,
          decision: "invalid_signature",
          resultHtml: "<h3>Invalid Approval Signature</h3><p>Signature verification failed. Email was NOT sent.</p>",
        });
      }

      if (rec.status !== "pending") {
        return sendJson(res, 200, {
          allowed: false,
          decision: "already_decided",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: `<h3>Already Processed</h3><p>This approval was already handled (status: <strong>${escapeHtml(rec.status)}</strong>). No duplicate email was sent.</p>`,
        });
      }

      const now = Date.now();
      if (now > rec.expiresAt) {
        rec.status = "expired";
        rec.decidedAt = new Date(now).toISOString();
        rec.decisionReason = "Approval expired before confirmation";
        saveStore(store, activeStorePath);
        if (singleShotArm.approvalId === rec.approvalId) disarmStage2();
        return sendJson(res, 200, {
          allowed: false,
          decision: "expired",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: `<h3>Approval Expired</h3><p>This approval expired at ${escapeHtml(new Date(rec.expiresAt).toISOString())} and was NOT sent.</p>`,
        });
      }

      if (action === "reject") {
        rec.status = "rejected";
        rec.decidedAt = new Date(now).toISOString();
        rec.decisionReason = "Explicitly rejected by human reviewer";
        saveStore(store, activeStorePath);
        if (singleShotArm.approvalId === rec.approvalId) disarmStage2();
        return sendJson(res, 200, {
          allowed: false,
          decision: "rejected",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          recruiterEmail: rec.recruiterEmail,
          stage2DispatchArmed: isDispatchArmedFor(null, now),
          resultHtml: `<h3>Application Rejected</h3><p>Marked as rejected for <strong>${escapeHtml(rec.jobTitle)}</strong> (${escapeHtml(rec.recruiterEmail)}). No email was sent to the recruiter.</p>`,
        });
      }

      const cleanRecruiterEmail = String(rec.recruiterEmail || "").trim();
      const expectedRecruiterEmail = String(body.expectedRecruiterEmail || "").trim();

      if (action === "arm") {
        if (!expectedRecruiterEmail || normEmail(expectedRecruiterEmail) !== normEmail(cleanRecruiterEmail)) {
          return sendJson(res, 200, {
            allowed: false,
            decision: "recipient_mismatch",
            currentStatus: rec.status,
            approvalId: rec.approvalId,
            resultHtml: "<h3>Recipient Validation Failed</h3><p>Submitted recipient email did not match the approved application record. Stage 2 remains LOCKED.</p>",
          });
        }
        const armCheck = validateRecordEligibilityForArm(store, rec, now);
        if (!armCheck.ok) {
          if (armCheck.decision === "duplicate_blocked" || armCheck.decision === "cap_exceeded") {
            rec.status = armCheck.decision;
            rec.decidedAt = new Date(now).toISOString();
            rec.decisionReason = armCheck.error;
            saveStore(store, activeStorePath);
          }
          return sendJson(res, 200, {
            allowed: false,
            decision: armCheck.decision,
            stage2DispatchArmed: false,
            armedApprovalId: armCheck.armedApprovalId || singleShotArm.approvalId || null,
            currentStatus: rec.status,
            approvalId: rec.approvalId,
            resultHtml: `<h3>Cannot Arm Application</h3><p>${escapeHtml(armCheck.error)}. No email was sent.</p>`,
          });
        }

        singleShotArm = {
          approvalId: rec.approvalId,
          armedAt: now,
          expiresAt: now + activeArmTtlMs,
        };
        const actionPostUrl = `${N8N_WEBHOOK_BASE}/job-approval-confirm`;
        return sendJson(res, 200, {
          allowed: false,
          decision: "armed_single_application",
          stage2DispatchArmed: true,
          armedApprovalId: rec.approvalId,
          armedExpiresAt: singleShotArm.expiresAt,
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: buildStep2ConfirmFormHtml(rec, actionPostUrl, singleShotArm.expiresAt, false),
        });
      }

      // action === "approve"
      if (!isDispatchArmedFor(rec.approvalId, now)) {
        const armedOther = Boolean(getArmedConflictId(rec.approvalId, now));
        return sendJson(res, 200, {
          allowed: false,
          decision: "stage2_locked",
          stage2DispatchArmed: false,
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: armedOther
            ? "<h3>Stage 2 Armed for Another Application</h3><p>Stage 2 is armed only for a different approval ID. This pending approval was NOT modified or sent.</p>"
            : "<h3>Stage 2 Dispatch Locked</h3><p>Live recruiter dispatch is currently locked (<code>STAGE2_DISPATCH_ARMED=false</code>). Open the page in Review Mode and click <strong>Approve Application (Arm for 5 Minutes)</strong> first.</p>",
        });
      }

      if (body.confirmedCheckbox !== true) {
        return sendJson(res, 200, {
          allowed: false,
          decision: "confirmation_required",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: "<h3>Confirmation Required</h3><p>You must check the explicit confirmation checkbox before dispatching this application. No email was sent.</p>",
        });
      }

      if (!isValidRecruiterEmail(cleanRecruiterEmail)) {
        return sendJson(res, 200, {
          allowed: false,
          decision: "invalid_recruiter_email",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: "<h3>Invalid Recruiter Email</h3><p>Recruiter email address failed safety validation. No email was sent.</p>",
        });
      }

      if (!expectedRecruiterEmail || normEmail(expectedRecruiterEmail) !== normEmail(cleanRecruiterEmail)) {
        return sendJson(res, 200, {
          allowed: false,
          decision: "recipient_mismatch",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: "<h3>Recipient Validation Failed</h3><p>Submitted recipient email did not match the approved application record. No email was sent.</p>",
        });
      }

      if (!findPdf()) {
        return sendJson(res, 200, {
          allowed: false,
          decision: "missing_resume_pdf",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: "<h3>Resume PDF Missing</h3><p>Resume attachment could not be verified on disk. No email was sent.</p>",
        });
      }

      const dupMatch = findAppliedMatch(store, rec);
      if (dupMatch) {
        rec.status = "duplicate_blocked";
        rec.decidedAt = new Date(now).toISOString();
        rec.decisionReason = `Already applied to ${dupMatch.recruiterEmail || dupMatch.jobUrl}`;
        saveStore(store, activeStorePath);
        if (singleShotArm.approvalId === rec.approvalId) disarmStage2();
        return sendJson(res, 200, {
          allowed: false,
          decision: "duplicate_blocked",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          resultHtml: `<h3>Duplicate Blocked</h3><p>An application for this recruiter or job was already sent previously. No duplicate email was sent.</p>`,
        });
      }

      const execCount = countApprovedInExecution(store, rec.executionId);
      if (execCount >= MAX_APPROVED_PER_EXECUTION) {
        rec.status = "cap_exceeded";
        rec.decidedAt = new Date(now).toISOString();
        rec.decisionReason = `Execution cap reached (${execCount}/${MAX_APPROVED_PER_EXECUTION})`;
        saveStore(store, activeStorePath);
        if (singleShotArm.approvalId === rec.approvalId) disarmStage2();
        return sendJson(res, 200, {
          allowed: false,
          decision: "cap_exceeded",
          currentStatus: rec.status,
          approvalId: rec.approvalId,
          execApprovedCount: execCount,
          maxApprovedPerExecution: MAX_APPROVED_PER_EXECUTION,
          resultHtml: `<h3>Execution Cap Reached</h3><p>Maximum of ${MAX_APPROVED_PER_EXECUTION} approved recruiter emails for execution #${escapeHtml(rec.executionId)} has already been reached.</p>`,
        });
      }

      // Atomic transition to approved_sending AND immediate consumption of single-shot arm
      rec.status = "approved_sending";
      rec.approvedAt = new Date(now).toISOString();
      rec.decidedAt = rec.approvedAt;
      saveStore(store, activeStorePath);
      if (!staticStage2Armed) disarmStage2();

      const effectiveSendTo = LIVE_RECRUITER_SEND_ENABLED ? rec.recruiterEmail : SAFE_INBOX_EMAIL;
      const effectiveSubject = LIVE_RECRUITER_SEND_ENABLED
        ? rec.emailSubject
        : `[SAFE APPROVAL TEST -> intended: ${rec.recruiterEmail}] ${rec.emailSubject}`;

      return sendJson(res, 200, {
        allowed: true,
        decision: "approved_ready_to_send",
        currentStatus: rec.status,
        approvalId: rec.approvalId,
        executionId: rec.executionId,
        liveRecruiterSendEnabled: LIVE_RECRUITER_SEND_ENABLED,
        effectiveSendTo,
        effectiveSubject,
        intendedRecruiterEmail: rec.recruiterEmail,
        emailSubject: rec.emailSubject,
        emailHtmlBody: rec.emailHtmlBody,
        company: rec.company,
        jobTitle: rec.jobTitle,
        jobUrl: rec.jobUrl,
      });
    } catch (e) {
      return sendJson(res, 400, { allowed: false, decision: "error", error: e.message });
    }
  }

  if (req.method === "POST" && route === "/approval/complete") {
    try {
      const body = await readJsonBody(req);
      const id = String(body.id || "");
      const success = Boolean(body.success);
      const store = loadStore(activeStorePath);
      const rec = store.records[id] || null;
      if (!rec) return sendJson(res, 404, { error: "Record not found" });

      if (rec.status !== "approved_sending") {
        return sendJson(res, 409, { error: `Invalid transition from status ${rec.status}` });
      }

      const nowIso = new Date().toISOString();
      if (success) {
        rec.status = "sent";
        rec.sentAt = nowIso;
        rec.gmailMessageId = String(body.gmailMessageId || "");
        rec.safeModeUsed = !LIVE_RECRUITER_SEND_ENABLED;
        store.appliedHistory.push({
          approvalId: rec.approvalId,
          executionId: rec.executionId,
          dedupeKey: rec.dedupeKey,
          recruiterEmail: rec.recruiterEmail,
          jobUrl: rec.jobUrl,
          company: rec.company,
          jobTitle: rec.jobTitle,
          gmailMessageId: rec.gmailMessageId,
          sentAt: nowIso,
          safeModeUsed: rec.safeModeUsed,
        });
      } else {
        rec.status = "send_failed";
        rec.failedAt = nowIso;
        rec.sendError = sanitizeErrorText(body.error || "Unknown Gmail send error");
      }

      saveStore(store, activeStorePath);
      if (!staticStage2Armed) disarmStage2();

      const relockNote = !staticStage2Armed
        ? "<p style=\"color:#6b7280;font-size:12px;\">Stage 2 has automatically re-locked (STAGE2_DISPATCH_ARMED=false).</p>"
        : "";
      const resultHtml = success
        ? `<h3>${LIVE_RECRUITER_SEND_ENABLED ? "Application Sent" : "Safe Inbox Approved Dispatch Complete"}</h3>
           <p><strong>Role:</strong> ${escapeHtml(rec.jobTitle)} (${escapeHtml(rec.company)})<br>
           <strong>Intended Recruiter:</strong> ${escapeHtml(rec.recruiterEmail)}<br>
           <strong>Actual Recipient:</strong> ${escapeHtml(LIVE_RECRUITER_SEND_ENABLED ? rec.recruiterEmail : SAFE_INBOX_EMAIL)}<br>
           <strong>Gmail Message ID:</strong> ${escapeHtml(rec.gmailMessageId)}</p>${relockNote}`
        : `<h3>Application Delivery Failed</h3><p>Error: ${escapeHtml(rec.sendError)}</p>${relockNote}`;

      return sendJson(res, 200, {
        ok: true,
        approvalId: rec.approvalId,
        status: rec.status,
        stage2DispatchArmed: isDispatchArmedFor(null),
        gmailMessageId: rec.gmailMessageId || "",
        resultHtml,
      });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  return sendJson(res, 404, { error: "Not found" });
  });
}

if (require.main === module) {
  const server = createApprovalServer();
  server.listen(PORT, HOST, () => {
    console.log(`Private resume & approval server listening on http://${HOST}:${PORT}`);
    console.log("LIVE_RECRUITER_SEND_ENABLED:", LIVE_RECRUITER_SEND_ENABLED);
    console.log("STATIC_STAGE2_ARMED:", STATIC_STAGE2_ARMED);
    console.log("PDF found at startup:", findPdf() || "NOT FOUND YET");
  });
}

module.exports = {
  createApprovalServer,
  signAction,
  verifyActionSig,
};

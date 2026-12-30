# Automated Job Application Agent (Human-Approved n8n Pipeline)

An n8n-orchestrated job discovery and application workflow that scrapes recent LinkedIn hiring posts via Apify, applies deterministic JavaScript fresher/entry-level filtering (`code/job-fit-filter.js`), resolves recruiter emails (including bounded official career-page lookups via `server/career-extractor.js`), generates role-tailored HTML application previews using Groq LLMs, and gates every live recruiter email behind an authenticated **Review Mode → Single-Application Arm → Explicit Checkbox Dispatch** workflow (`server/resume-server.js` + `workflow/approval-dispatcher.json`).

Built upon the original n8n workflow architecture by [Likhitha Samala](https://github.com/Likhithasamala/automated-job-application-agent), customized and extended with human-in-the-loop safety gates, rate-limit hardening, and local approval state management by **Rongali Pradeep Kumar** (`@Pradeep1172`).

![The workflow in n8n](docs/workflow-canvas.png)

---

## Key Capabilities & Safety Architecture

### 1. Stage 1 — Job Discovery & Preview Producer (`workflow/job-apply-agent.json`)
- Scrapes recent LinkedIn hiring posts across 8 targeted queries using Apify (`harvestapi/linkedin-post-search`).
- Runs deterministic pre-LLM filtering in [`code/job-fit-filter.js`](code/job-fit-filter.js):
  - Prioritizes fresher, 0–1 year, graduate, and relevant software/AI internship roles in India or explicitly remote-from-India.
  - Flags unclear experience/location/0–2 year roles into a bounded **manual review queue** instead of auto-applying.
  - Rejects mandatory 2+ year/senior roles, C2C/US-only restrictions, unpaid/training-fee posts, QA/non-technical noise, and engagement-bait/referral-only posts.
- Enforces cross-run deduplication and `appliedHistory` pre-filtering **before** calling Groq.
- Extracts recruiter emails from posts or bounded public career pages (`POST /career-email/resolve`) and records ATS links (`Workday`, `Greenhouse`, `Lever`, etc.) in the daily summary.
- Generates role-specific HTML emails across three Groq branches with sequential pacing, exponential backoff on HTTP `429`/empty outputs, strict JSON/CV-factuality validation, and post-preview deduplication commit.
- Registers every preview with `server/resume-server.js` (`POST /approval/register`) and emails approval previews exclusively to your own inbox first.

### 2. Stage 2 — Human-in-the-Loop Approval Dispatcher (`workflow/approval-dispatcher.json` + `server/resume-server.js`)
Live recruiter dispatch is **locked by default** (`STAGE2_DISPATCH_ARMED=false`):
1. **Review Mode (`GET /webhook/job-approval`):** Clicking **Approve & Send** in your preview email opens a read-only Review Mode page displaying company, role, recruiter email, subject, email body, CV status, and execution cap (`MAX_APPROVED_PER_EXECUTION=2`). `GET` requests never arm Stage 2, mutate records, or send email.
2. **Single-Application 5-Minute Arm (`POST /approval/decide` `action=arm`):** Clicking **Approve Application (Arm for 5 Minutes)** unlocks Stage 2 exclusively for that single `approvalId` for 5 minutes (blocking concurrent arming of other records with `arm_conflict`).
3. **Explicit Dispatch (`POST /approval/decide` `action=approve`):** Requires ticking `"I confirm that I want to send this application to <recruiterEmail>."` and clicking **Confirm Approve & Dispatch**, after which Stage 2 verifies HMAC-SHA256 signatures (`timingSafeEqual`), expiry, PDF attachment, recipient match, duplicate protection (`appliedHistory`), and execution caps before sending and immediately re-locking Stage 2.
4. **Reject Anytime (`action=reject`):** Marks an approval rejected without arming Stage 2.

### 3. Independent Error Notifier (`workflow/error-notifier.json`)
- Captures upstream/pre-dataset failures (such as Apify auth/quota errors), redacts tokens/keys/headers before formatting alerts, deduplicates by `executionId` (plus a bounded 10-minute fingerprint window for trigger-level errors), and sends alerts only to your configured email.

---

## Repository Structure

| Path | Description |
| --- | --- |
| `workflow/job-apply-agent.json` | Main Stage 1 n8n workflow (uses `REPLACE_ME` credential placeholders and placeholder email). |
| `workflow/approval-dispatcher.json` | Stage 2 webhook approval dispatcher workflow (`REPLACE_ME` Gmail placeholder). |
| `workflow/error-notifier.json` | Independent n8n Error Trigger notification workflow (`REPLACE_ME` Gmail placeholder). |
| `code/job-fit-filter.js` | Standalone JavaScript eligibility & URL-extraction filter matching Stage 1. |
| `server/resume-server.js` | Local authenticated resume PDF server & HMAC-signed two-stage Approval Store server. |
| `server/career-extractor.js` | Bounded SSRF-safe public career-page recruiter email & ATS link extractor. |
| `scripts/start-agent.bat` | Portable Windows startup launcher checking `/health` (`:5679`) and `/healthz` (`:5678`). |
| `scripts/stop-agent.bat` | Portable Windows shutdown script verifying process identity before stopping ports `5679`/`5678`. |
| `.env.example` | Environment variable template (copy to `.env`; secrets and `data/` are excluded by `.gitignore`). |
| `docs/` | Workflow architecture screenshots from the original upstream template. |
| `LICENSE` | MIT License. |

---

## Quick Setup

1. **Configure environment variables**
   - Copy `.env.example` to `.env` (never commit `.env`):
     - Set a strong random `RESUME_ACCESS_TOKEN`.
     - Set `SAFE_INBOX_EMAIL` and `SUMMARY_EMAIL_TO` to your email address.
     - Keep `LIVE_RECRUITER_SEND_ENABLED=false` and `STAGE2_DISPATCH_ARMED=false` until Safe Inbox previews are verified.
   - Place your resume PDF in the repository root as `resume.pdf` (or set `RESUME_PDF_PATH`). `*.pdf` is ignored by `.gitignore`.

2. **Start the local Resume & Approval Server**
   - With Node.js 22+ installed (uses built-in `node:sqlite`):
     ```bash
     node server/resume-server.js
     ```
   - Verify `http://127.0.0.1:5679/health` returns `200 OK`.

3. **Import n8n workflows & connect credentials**
   - Import `workflow/job-apply-agent.json`, `workflow/approval-dispatcher.json`, and `workflow/error-notifier.json` into your local n8n instance (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, `RESUME_ACCESS_TOKEN` exported in n8n's environment).
   - Add **Apify API**, **Groq API**, and **Gmail OAuth2** credentials in n8n and replace every `REPLACE_ME` node reference.
   - Replace `your-email@example.com` in the workflow email nodes with your own email address, and update the candidate profile block inside the AI Agent prompts if adapting for yourself.
   - Keep `Schedule Trigger1` disabled until manual runs and Safe Inbox previews are tested end-to-end.

4. **Windows helper scripts**
   - Use [`scripts/start-agent.bat`](scripts/start-agent.bat) and [`scripts/stop-agent.bat`](scripts/stop-agent.bat) to start/stop both services cleanly.

---

## Attribution & License

- Original n8n architecture and base documentation by **Likhitha Samala** ([Likhithasamala/automated-job-application-agent](https://github.com/Likhithasamala/automated-job-application-agent)).
- Adapted, hardened, and extended by **Rongali Pradeep Kumar** ([Pradeep1172](https://github.com/Pradeep1172)).
- Licensed under the [MIT License](LICENSE).

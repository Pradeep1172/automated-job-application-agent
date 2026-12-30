// ============================================================
//  JOB FIT FILTER  —  Rongali Pradeep Kumar (B.Tech CSE 2027)
//  Runs BEFORE any career-page lookup, LLM call, or email so
//  budget is only spent on eligible or safe-review openings.
//
//  POLICY (2027 Graduate / India & Remote-from-India Pipeline):
//    * PRIORITIZE India-based & genuinely remote-from-India roles
//    * PRIORITIZE SWE, Backend, Full Stack, Java, Python, Node.js,
//      React, AI Engineer, Generative AI, LLM, and RAG roles
//    * ACCEPT fresher, graduate, 0-1 year, and relevant tech internships
//    * ROUTE 0-2 years, ambiguous Remote, & soft 2026-batch posts to
//      bounded [MANUAL REVIEW] previews (never auto-sent to recruiters)
//    * HARD REJECT US-only, C2C-only, foreign on-site, non-India remote,
//      strict prior-batch-only drives, mandatory 2+ yrs, senior/manager,
//      QA/testing, non-tech, OpenToWork, referral-only, unpaid, fee/scam,
//      and non-vacancy editorial/news posts
// ============================================================

// ---- CONFIG -------------------------------------------------
const MIN_YEARS = 0;
const MAX_YEARS = 1; // Primary clear_fresher_fit: 0-1 year
const MANUAL_REVIEW_MAX_YEARS = 2; // 0-2 years routed to manual-review preview queue
const ALLOW_TECH_INTERNSHIPS = true;
const ALLOW_QA_ROLES = false; // Exclude QA/Testing roles unless explicitly enabled
const BLOCK_SENIOR_AND_MANAGER = true;
const BLOCK_NONTECH = true;
const ENABLE_MANUAL_REVIEW_PREVIEWS = true;
const MAX_MANUAL_REVIEW_PREVIEWS = 5;
// -------------------------------------------------------------

const RE_INTERN = /\b(intern|interns|interning|internship|internships)\b/i;

const RE_GET = /\b(graduate\s+engineer\s+trainee|\bget\b|engineer\s+trainee|software\s+trainee|developer\s+trainee|associate\s+software\s+engineer|junior\s+(?:software|python|java|backend|frontend|full[\s-]?stack|ai|ml|web)\s+(?:engineer|developer)|entry[\s-]?level|fresher|freshers|new\s+grad(?:uate)?|2027\s+(?:batch|batches|grad|graduate|graduates|passout|passouts))\b/i;

const RE_CSUITE_OR_MANAGER = /\b(chief\s+\w+\s+officer|\bcto\b|\bceo\b|\bcfo\b|\bcoo\b|vice\s+president|\bvp\b\s+of\s+\w+|\bavp\b|head\s+of\s+(?:engineering|technology|ai|product|development)|director\s+of\s+(?:engineering|technology|ai|product)|(?:engineering|project|product|program|delivery|qa|it|technical|account|operations)\s+manager|scrum\s+master)\b/i;

const RE_SENIOR_TITLE = /\b(senior|sr\.?|staff|principal|principle|distinguished|fellow|architect|team\s+lead|tech\s+lead|technical\s+lead|engineering\s+lead|associate\s+tech\s+lead|lead\s+(?:software|backend|frontend|full[\s-]?stack|web|java|python|ai|ml|data|devops|cloud|qa)\s+(?:engineer|developer))\b/i;

const RE_QA_ROLE = /\b(qa\s+(?:engineer|analyst|intern|lead|specialist|tester)|quality\s+assurance|software\s+test(?:er|ing)|manual\s+testing|automation\s+tester|\bsdet\b|qr\/\s*testing)\b/i;

const RE_NONTECH = /\b(hr\s+(?:executive|intern|generalist|recruiter)|talent\s+acquisition|recruiter|customer\s+(?:support|service)\s+(?:executive|associate)|business\s+development|sales\s+(?:executive|manager|intern|representative)|inside\s+sales|telecaller|bpo|digital\s+marketing|seo\s+(?:executive|intern|specialist)|social\s+media\s+manager|content\s+writer|copywriter|graphic\s+designer|ui\/ux\s+designer|video\s+editor|accountant|chartered\s+accountant|finance\s+(?:executive|intern|operations)|legal\s+associate|delivery\s+driver|warehouse|receptionist)\b/i;

const RE_TARGET_TECH = /\b(software\s+(?:engineer|developer)|full[\s-]?stack|backend\s+(?:engineer|developer)|frontend\s+(?:engineer|developer)|python\s+developer|java\s+developer|node\.?js|react\.?js|express\.?js|ai\s+engineer|generative\s+ai|gen\s*ai|\bllm\b|\brag\b|langchain|langgraph|machine\s+learning|deep\s+learning|associate\s+software\s+engineer|web\s+developer)\b/i;

const RE_TECH_SIGNAL = /\b(software|developer|engineer|engineering|programming|coding|full[\s-]?stack|backend|front[\s-]?end|frontend|java|python|javascript|typescript|react|node\.?js|express\.?js|django|rest\s*api|sql|mysql|mongodb|ai|ml|machine\s+learning|deep\s+learning|generative\s+ai|llm|rag|langchain|langgraph|cloud|devops|data\s+science|sde|get|it|tech)\b/i;

const RE_UNPAID = /\b(unpaid|no\s+stipend|without\s+stipend|without\s+pay|zero\s+stipend|honorary|volunteer\s+position|commission[\s-]only|equity[\s-]only|0\s+stipend)\b/i;
const RE_NON_GENUINE = /\b(registration\s+fee|training\s+fee|course\s+fee|enrollment\s+fee|security\s+deposit|pay\s+after\s+placement|paid\s+training\s+(?:program|internship)|100%\s+job\s+guarantee|guaranteed\s+placement\s+program)\b/i;
const RE_ENGAGEMENT_BAIT = /\b(comment\s+(?:["'`]?(?:interested|yes|cfbr|cv|resume|hiring|me|info)["'`]?\s+)?(?:below|down|here)|like\s+(?:and|&)\s+(?:repost|share|comment)|repost\s+this\s+(?:for|to)\s+reach|comment\s+cfbr|cfbr\s+for\s+better\s+reach)\b/i;

const RE_SEEKER = /\b(i\s+am\s+(?:looking|actively\s+looking|searching|seeking)\s+for|i'?m\s+(?:looking|actively\s+looking|open)\s+for|open\s+to\s+work|#opentowork|seeking\s+(?:my\s+first\s+|an?\s+)?(?:opportunity|role|job|internship)|hire\s+me|please\s+refer\s+me|anyone\s+hiring|my\s+resume\s+is\s+attached|attaching\s+my\s+cv)\b/i;

const RE_REFERRAL_ONLY = /\b(happy\s+to\s+refer|dm\s+me\s+for\s+(?:a\s+)?referral|drop\s+(?:your\s+)?resume\s+for\s+(?:a\s+)?referral|looking\s+for\s+referrals?|referral\s+drive|send\s+job\s+id\s+for\s+referral)\b/i;

const RE_HIRING_INTENT = /\b(hiring|we'?re\s+hiring|we\s+are\s+hiring|looking\s+for|apply\s+now|apply\s+here|send\s+(?:your\s+)?(?:resume|cv)|job\s+alert|opening(?:s)?|position(?:s)?|vacancy|vacancies|join\s+our\s+team|freshers?\s+(?:can\s+apply|welcome|eligible)|off[\s-]?campus\s+(?:drive|hiring)|eligibility)\b/i;
const RE_EDITORIAL_SIGNAL = /\b(placement\s+season|told\s+mint|in\s+a\s+report|market\s+analysis|layoffs?\s+trend|industry\s+report|opinion:|thread:|career\s+advice)\b/i;

// Location & Work-Authorization patterns
const RE_US_ONLY_OR_C2C = /\b(us\s+citizens?\s+only|u\.s\.\s+citizens?\s+only|citizen\s+or\s+gc\s+only|green\s+card\s+only|gc\s+holders?\s+only|h1b\s+(?:only|transfer|required)|opt\s*\/\s*cpt|ead\s+only|\bc2c\b|corp[\s-]to[\s-]corp|w2\s+only|1099\s+only|authorized\s+to\s+work\s+in\s+the\s+(?:us|u\.s\.|united\s+states)|eligible\s+to\s+work\s+in\s+the\s+(?:us|u\.s\.|united\s+states)|us\s+work\s+authorization\s+(?:is\s+)?required|must\s+(?:be\s+)?(?:a\s+)?us\s+resident|remote\s*[-–(]\s*(?:us|usa|u\.s\.)\s*(?:only)?\s*[-–)]?)\b/i;

const RE_FOREIGN_AUTH_UNCLEAR = /\b(work\s+authorization\s+required|must\s+be\s+authorized\s+to\s+work|no\s+visa\s+sponsorship|sponsorship\s+(?:is\s+)?not\s+(?:available|provided|offered))\b/i;

const RE_INDIA_LOCATION = /\b(india|pan[\s-]?india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|navi\s+mumbai|thane|delhi|new\s+delhi|ncr|noida|greater\s+noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|chandigarh|mohali|indore|bhubaneswar|kochi|cochin|thiruvananthapuram|trivandrum|coimbatore|nagpur|surat|vadodara|visakhapatnam|vizag|mysuru|mysore|lucknow|lpa|inr|₹|rs\.?)\b/i;

const RE_GLOBAL_REMOTE = /\b(remote\s*[-–,(/:]\s*india|india\s*[-–,(/:]\s*remote|remote\s+from\s+india|anywhere\s+in\s+india|wfh\s+india|ist\s+(?:timezone|hours|overlap)|apac\s+remote|worldwide\s+remote|global(?:ly)?\s+remote|remote\s*\(\s*global\s*\)|remote\s*[-–]\s*anywhere|work\s+from\s+anywhere)\b/i;

const RE_ANY_REMOTE = /\b(remote|work\s+from\s+home|\bwfh\b)\b/i;

const RE_FOREIGN_ON_SITE = /\b(united\s+states|\busa\b|\bu\.s\.a?\b|canada|toronto|vancouver|montreal|new\s+york|san\s+francisco|austin|seattle|texas|california|boston|chicago|london|united\s+kingdom|\buk\b|manchester|europe|\beu\b|germany|berlin|munich|france|paris|netherlands|amsterdam|ireland|dublin|dubai|\buae\b|abu\s+dhabi|qatar|doha|saudi|riyadh|egypt|cairo|singapore|hong\s+kong|australia|sydney|melbourne|new\s+zealand)\b/i;

const RE_NON_INDIA_REMOTE_TRAP = /\b(remote\s*[-–,(/:]\s*(?:us|usa|u\.s\.|canada|uk|europe|eu|emea|latam|est|pst|cet|cst)\b|(?:us|usa|u\.s\.|canada|uk|europe|eu)\s+remote\b|\$\s*(?:[6-9]\d|1\d\d|2\d\d)\s*,?\s*000|\$\s*(?:[6-9]\d|1\d\d)k)\b/i;

const RE_EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const RE_URL = /https?:\/\/[^\s)>\]"'`<]+/gi;

const RE_BATCH_NUMS = /\b(202[0-6])\b/gi;
const RE_BATCH_STRICT_PHRASE = /\b(?:(?:202[0-6]\s*(?:,|&|and|\/|or|-|to)\s*202[0-6](?:\s*(?:,|&|and|\/|or|-|to)\s*202[0-6])*)\s*(?:batch|batches|passout|passouts|grad|grads|graduate|graduates)?|only\s+(?:for\s+)?(?:202[0-6](?:\s*(?:,|&|and|\/|or)\s*202[0-6])*)\s*(?:batch|batches|passout|passouts|graduates?)?|202[0-6]\s*(?:batch|batches|passout|passouts|graduates?)\s+only|eligible\s+batches?\s*[:\-]?\s*202[0-6](?:\s*(?:,|&|and|\/|or)\s*202[0-6])+|must\s+have\s+graduated\s+in\s+202[0-6])\b/i;

const RE_SOCIAL_URL_HOST = /(?:^|\.)(?:linkedin\.com|licdn\.com|whatsapp\.com|wa\.me|t\.me|telegram\.me|youtube\.com|youtu\.be|instagram\.com|twitter\.com|x\.com|facebook\.com|github\.com|linktr\.ee|tr\.ee)$/i;

const RE_TARGET_STACK = /\b(software\s+engineer|software\s+developer|full[\s-]?stack|backend|frontend|java|python|javascript|react|node\.?js|express\.?js|rest\s*api|mysql|mongodb|ai\s+engineer|generative\s+ai|llm|rag|langchain|langgraph|machine\s+learning|deep\s+learning)\b/gi;

const RE_COMPANY_LINE = /(?:^|\n)\s*(?:🏢\s*)?(?:company|organization|employer|hiring\s+at)\s*[:\-–]\s*([^\n,|]+)/i;

function normalizeText(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMultiline(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\r\n/g, '\n')
    .trim();
}

/** Safely extract a validated lowercased public hostname from an HTTP(S) URL without global URL. */
function extractHostnameRegex(rawUrl) {
  const cleaned = String(rawUrl || '')
    .replace(/[\u200b-\u200f\ufeff]/g, '')
    .trim();
  const m = cleaned.match(/^https?:\/\/(?:[^/@?#]+@)?([a-z0-9.-]+)(?::\d{1,5})?(?:[/?#]|$)/i);
  if (!m || !m[1]) return '';
  const host = m[1].toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!host || !host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return '';
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return '';
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(host)) return '';
  return host;
}

/** Extract external apply/career URLs (including lnkd.in) safely without relying on global URL. */
function extractExternalApplyUrls(rawText) {
  const src = String(rawText || '').replace(/[\u200b-\u200f\ufeff]/g, '');
  const re = new RegExp(RE_URL.source, 'gi');
  const candidates = [];
  const seen = new Set();
  let m;
  let order = 0;

  while ((m = re.exec(src)) !== null) {
    const clean = m[0].replace(/[.,;!?]+$/, '');
    const host = extractHostnameRegex(clean);
    if (!host || RE_SOCIAL_URL_HOST.test(host)) continue;

    const beforeCtx = src.slice(Math.max(0, m.index - 90), m.index);
    const isCommunityChannel = /\b(?:whatsapp|telegram|join\s+(?:our|my)\s+(?:channel|group)|daily\s+(?:job\s+)?updates|hr\s+network|follow\s+us)\b/i.test(beforeCtx) &&
      !/\b(?:apply|career|job\s+link|official\s+link)\b/i.test(beforeCtx.slice(-30));
    if (isCommunityChannel) continue;

    if (!seen.has(clean)) {
      seen.add(clean);
      const priority = /\b(?:apply|career|careers|jobs?|opening|register|official)\b/i.test(beforeCtx) ? 10 : 0;
      candidates.push({ url: clean, priority, order: order++ });
    }
  }

  candidates.sort((a, b) => (b.priority - a.priority) || (a.order - b.order));
  return candidates.map(c => c.url);
}

function extractRoleTitle(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const roleLine = lines.find(l => /^(?:💼\s*)?(?:role|position|job\s*title|opening)\s*[:\-–]/i.test(l));
  if (roleLine) {
    const val = roleLine.replace(/^(?:💼\s*)?(?:role|position|job\s*title|opening)\s*[:\-–]\s*/i, '').trim();
    if (val) return val.slice(0, 90);
  }
  const first = (lines[0] || '')
    .replace(/^(?:🚀|🔥|🚨|💼|📢|🤖|✨|✅|#hiring|we'?re\s+hiring|we\s+are\s+hiring|hiring\s+alert|hiring)[:\s|\-–]*/i, '')
    .replace(/\s*\|.*$/, '')
    .trim();
  return (first || 'Software / AI Role').slice(0, 90);
}

/**
 * Inspect numbered sub-role blocks (e.g. "1. DevOps Engineer ... 2. Python Developer ...")
 * and pick the highest-priority eligible tech sub-role when present.
 */
function parseMultiRoleBlocks(multilineText) {
  const lines = String(multilineText || '').split('\n');
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    if (m && m[2].trim().length >= 3 && m[2].trim().length <= 80 && !/\b(?:lpa|years?\s+of|marks|cgpa|salary|perks)\b/i.test(m[2])) {
      if (current) blocks.push(current);
      current = { title: m[2].trim(), lines: [line] };
    } else if (current) {
      if (/^\s*(?:📩|📞|🔗|👉|apply|contact|who\s+can\s+apply|salary|location)\b/i.test(line.trim())) {
        blocks.push(current);
        current = null;
      } else {
        current.lines.push(line);
      }
    }
  }
  if (current) blocks.push(current);
  if (blocks.length < 2) return null;

  const scored = [];
  for (const b of blocks) {
    const title = b.title;
    const blockText = b.lines.join(' ');
    if (RE_NONTECH.test(title) || /\bno\s+coding\s+needed\b/i.test(blockText)) continue;
    if (!ALLOW_QA_ROLES && RE_QA_ROLE.test(title)) continue;
    if (BLOCK_SENIOR_AND_MANAGER && (RE_SENIOR_TITLE.test(title) || RE_CSUITE_OR_MANAGER.test(title))) continue;
    if (!RE_TECH_SIGNAL.test(title) && !RE_TECH_SIGNAL.test(blockText)) continue;

    let score = 0;
    if (RE_TARGET_TECH.test(title)) score += 40;
    if (/\b(python|java|full[\s-]?stack|backend|frontend|software\s+(?:engineer|developer)|ai|gen[\s-]?ai|ml|node|react)\b/i.test(title)) score += 30;
    if (/\b(fresher|freshers|0\s*-\s*[12]|associate|junior|trainee)\b/i.test(blockText) || /\b(fresher|associate|junior|trainee)\b/i.test(title)) score += 20;
    if (/\bdevops\b/i.test(title)) score -= 5; // Prefer Python/Java/SWE/AI over DevOps when both appear
    scored.push({ title, blockText, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

function extractVerifiedCompany(rawText) {
  const txt = String(rawText || '');
  const m = txt.match(RE_COMPANY_LINE);
  if (m && m[1]) {
    const cand = m[1].replace(/\s*[-–|].*$/, '').trim();
    if (cand && cand.length >= 2 && cand.length <= 60 && !/^(confidential|stealth|hiring|unknown|not specified)$/i.test(cand)) {
      return cand;
    }
  }
  const hiredDash = txt.match(/(?:^|\n)\s*(?:🚀|🔥|🚨)?\s*(?:we\s+are\s+hiring|we'?re\s+hiring)\s*[\u2013\u2014\-|:]\s*([A-Z0-9][A-Za-z0-9&.,\- ]{2,55})(?=\r?\n|$)/i);
  if (hiredDash && hiredDash[1]) {
    const c = hiredDash[1].trim();
    if (c.length >= 2 && !/^(software|python|java|ai|full\s*stack|backend|frontend|remote|fresher)/i.test(c)) return c;
  }
  const hiredAt = txt.match(/\b(?:we\s+are\s+hiring|hiring\s+alert|join)\s+(?:at|for)\s+([A-Z][A-Za-z0-9&.\- ]{1,40})/);
  if (hiredAt && hiredAt[1]) {
    const c = hiredAt[1].trim();
    if (c.length >= 2 && !/^(our|a|the|freshers|software|python|java|ai|remote)/i.test(c)) return c;
  }
  return '';
}

function extractYearsRanges(text) {
  const ranges = [];
  const t = String(text || '');

  const reRange = /\b(\d{1,2})\s*(?:-|to|–)\s*(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\b/gi;
  let m;
  while ((m = reRange.exec(t)) !== null) {
    ranges.push([Number(m[1]), Number(m[2])]);
  }
  const rePlus = /\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/gi;
  while ((m = rePlus.exec(t)) !== null) {
    const lo = Number(m[1]);
    ranges.push([lo, null]);
  }
  const reExpPrefix = /(?:experience|exp)\s*[:\-–]?\s*(?:minimum|min\.?|at\s+least)?\s*(\d{1,2})\s*(?:\+|years?|yrs?)\b/gi;
  while ((m = reExpPrefix.exec(t)) !== null) {
    const lo = Number(m[1]);
    ranges.push([lo, lo]);
  }
  const reAtLeast = /\b(?:minimum|min\.?|at\s+least)\s*(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\s+(?:of\s+)?(?:experience|exp)?\b/gi;
  while ((m = reAtLeast.exec(t)) !== null) {
    const lo = Number(m[1]);
    ranges.push([lo, null]);
  }
  return ranges;
}

function checkSeniorOnRoleContext(cleaned, rawTitle) {
  // Check role title directly
  if (RE_SENIOR_TITLE.test(rawTitle) || RE_CSUITE_OR_MANAGER.test(rawTitle)) return true;
  // Check full text while ignoring editorial speaker quotes ("senior placement official")
  const scrubbed = cleaned
    .replace(/\bsenior\s+(?:placement|college|university|faculty)\s+(?:official|officer|coordinator)\b/gi, '')
    .replace(/\bunder\s+senior\s+(?:engineers?|engineering\s+guidance|mentorship|supervision)\b/gi, '')
    .replace(/\bmentored\s+by\s+senior\b/gi, '');
  return RE_SENIOR_TITLE.test(scrubbed) || RE_CSUITE_OR_MANAGER.test(scrubbed);
}

function evaluateJobPost(itemJson) {
  const j = itemJson || {};
  const content = String(j.content || '');
  const cleaned = normalizeText(content);
  const multiline = normalizeMultiline(content);
  const postUrl = String(j.linkedinUrl || j.url || '');

  const inlineEmailMatch = cleaned.match(RE_EMAIL);
  const inlineEmail = inlineEmailMatch ? inlineEmailMatch[0].toLowerCase() : '';
  const externalApplyUrls = extractExternalApplyUrls(content);
  const hasAnyApplyPath = Boolean(inlineEmail || externalApplyUrls.length > 0);

  let jobTitle = extractRoleTitle(content);
  let multiRoleContext = '';

  const multiBlocks = parseMultiRoleBlocks(multiline);
  if (multiBlocks && multiBlocks.length > 0) {
    jobTitle = multiBlocks[0].title.slice(0, 90);
    multiRoleContext = multiBlocks[0].blockText;
  }

  let reason = '';
  const reviewFlags = [];
  let expMin = null;
  let expMax = null;
  let expLabel = 'not_specified';

  if (!cleaned || cleaned.length < 40) {
    reason = 'empty_or_too_short';
  } else if (RE_NON_GENUINE.test(cleaned)) {
    reason = 'non_genuine_fee_or_scam';
  } else if (RE_UNPAID.test(cleaned)) {
    reason = 'unpaid_or_commission_only';
  } else if (RE_SEEKER.test(cleaned)) {
    reason = 'opentowork_or_job_seeker_post';
  } else if (RE_REFERRAL_ONLY.test(cleaned) && !inlineEmail && externalApplyUrls.length === 0) {
    reason = 'referral_only_post';
  } else if (RE_EDITORIAL_SIGNAL.test(cleaned) && !hasAnyApplyPath) {
    reason = 'not_a_genuine_vacancy';
  } else if (!RE_HIRING_INTENT.test(cleaned) && !hasAnyApplyPath) {
    reason = 'not_a_genuine_vacancy';
  } else if (RE_ENGAGEMENT_BAIT.test(cleaned) && !hasAnyApplyPath) {
    reason = 'engagement_bait_no_email';
  } else if (RE_US_ONLY_OR_C2C.test(cleaned)) {
    reason = 'us_or_c2c_work_auth_ineligible';
  } else if (BLOCK_SENIOR_AND_MANAGER && checkSeniorOnRoleContext(multiBlocks && multiBlocks.length > 0 ? multiRoleContext : cleaned, jobTitle)) {
    reason = 'senior_or_managerial_role';
  } else if (!ALLOW_QA_ROLES && RE_QA_ROLE.test(jobTitle)) {
    reason = 'qa_or_testing_role';
  } else if (!ALLOW_QA_ROLES && RE_QA_ROLE.test(cleaned) && !RE_TARGET_TECH.test(cleaned)) {
    reason = 'qa_or_testing_role';
  } else if (BLOCK_NONTECH && !(multiBlocks && multiBlocks.length > 0) && RE_NONTECH.test(cleaned) && !RE_TARGET_TECH.test(cleaned)) {
    reason = 'non_tech_role';
  } else if (BLOCK_NONTECH && multiBlocks && multiBlocks.length === 0 && RE_NONTECH.test(cleaned)) {
    reason = 'non_tech_role';
  } else if (!RE_TECH_SIGNAL.test(cleaned)) {
    reason = 'non_tech_or_unrelated';
  }

  // Location evaluation
  const isIndia = RE_INDIA_LOCATION.test(cleaned);
  const isGlobalRemote = RE_GLOBAL_REMOTE.test(cleaned);
  const isAnyRemote = RE_ANY_REMOTE.test(cleaned);
  const isForeignOnSite = RE_FOREIGN_ON_SITE.test(cleaned);
  const isNonIndiaRemoteTrap = RE_NON_INDIA_REMOTE_TRAP.test(cleaned);

  if (!reason) {
    if (isAnyRemote && isNonIndiaRemoteTrap && !isIndia && !/\b(worldwide|work\s+from\s+anywhere)\b/i.test(cleaned)) {
      reason = 'non_india_remote';
    } else if (isForeignOnSite && !isIndia && !isGlobalRemote && !isAnyRemote) {
      reason = 'non_india_location';
    } else if (RE_FOREIGN_AUTH_UNCLEAR.test(cleaned) && !isIndia) {
      reason = 'us_or_c2c_work_auth_ineligible';
    } else if (!isIndia && !isGlobalRemote) {
      if (isAnyRemote) {
        reviewFlags.push('Remote location country/timezone eligibility unclear (verify remote-from-India)');
      } else {
        reviewFlags.push('Location not clearly India or remote-from-India');
      }
    }
  }

  // Experience & Batch evaluation
  const evalScope = multiRoleContext ? `${multiRoleContext} ${cleaned}` : cleaned;
  const isIntern = RE_INTERN.test(evalScope);
  const isFresherOrGet = RE_GET.test(evalScope);

  if (!reason) {
    const expContext = multiRoleContext || cleaned;
    const ranges = extractYearsRanges(expContext);
    if (ranges.length > 0) {
      const mins = ranges.map(r => r[0]);
      const maxes = ranges.map(r => (r[1] === null ? 99 : r[1]));
      expMin = Math.min(...mins);
      expMax = Math.max(...maxes);
      expLabel = expMax === 99 ? (expMin + '+ years') : (expMin === expMax ? (expMin + ' years') : (expMin + '-' + expMax + ' years'));

      const hasClearFresherRange = ranges.some(([lo, hi]) => lo <= MAX_YEARS && (hi === null ? lo <= MAX_YEARS : hi >= MIN_YEARS));
      if (!hasClearFresherRange) {
        // Strict rejection for 2+, 3+, 1-3 without fresher
        const hasAnyZeroStart = ranges.some(([lo]) => lo === 0);
        if (expMin >= 2 || !hasAnyZeroStart || !isFresherOrGet) {
          reason = 'mandatory_2plus_years_' + expMin + (expMax === 99 ? '+' : '-' + expMax);
        } else {
          reviewFlags.push('Experience range extends beyond 1 yr (' + expLabel + ')');
        }
      } else if (expMin === 1 && (expMax === null || expMax >= 3) && !isFresherOrGet) {
        reason = 'mandatory_2plus_years_' + expLabel;
      } else if (expMax > MAX_YEARS) {
        reviewFlags.push('Experience range extends beyond 1 yr (' + expLabel + ')');
      }
    } else if (isIntern && ALLOW_TECH_INTERNSHIPS) {
      expLabel = 'internship';
    } else if (isFresherOrGet) {
      expLabel = 'fresher_0_1';
    } else {
      expLabel = 'not_specified';
      reviewFlags.push('Experience requirement not specified - manual review');
    }

    // Batch 2026 individual evaluation (for 2027 grad)
    if (!reason) {
      const mentions2027 = /\b2027\b/.test(cleaned);
      if (!mentions2027) {
        const olderBatches = [];
        let bm;
        RE_BATCH_NUMS.lastIndex = 0;
        while ((bm = RE_BATCH_NUMS.exec(cleaned)) !== null) {
          const idx = bm.index;
          const nearby = cleaned.slice(Math.max(0, idx - 45), Math.min(cleaned.length, idx + 45));
          if (/\b(batch|batches|passout|passouts|grad|grads|graduate|graduates|eligible)\b/i.test(nearby)) {
            olderBatches.push(bm[1]);
          }
        }
        if (olderBatches.length > 0) {
          const uniqBatches = [...new Set(olderBatches)].join(', ');
          const strictBatchOnly = RE_BATCH_STRICT_PHRASE.test(cleaned) && !/\b(freshers?\s+(?:welcome|can\s+apply|also)|2027)\b/i.test(cleaned);
          const startupGeneralFresher = /\b(freshers?\s+(?:eligible|welcome|can\s+apply|and\s+(?:candidates|experienced))|0\s*-\s*[12]\s*(?:yrs?|years?))\b/i.test(cleaned) && !/\bonly\b/i.test(cleaned) && olderBatches.every(y => y === '2026');
          if (strictBatchOnly && !startupGeneralFresher) {
            reason = 'ineligible_grad_batch_' + uniqBatches;
          } else {
            reviewFlags.push('Mentions earlier batch (' + uniqBatches + ') without 2027 - verify final-year eligibility');
          }
        }
      }
    }

    if (!reason && RE_ENGAGEMENT_BAIT.test(cleaned) && !inlineEmail) {
      reviewFlags.push('Contains engagement-bait phrasing alongside Apply URL - verify genuine vacancy');
    }
  }

  return {
    reason,
    reviewFlags,
    jobTitle,
    expMin,
    expMax,
    expLabel,
    inlineEmail,
    externalApplyUrls,
    isIndia,
    isGlobalRemote,
    isAnyRemote,
    isIntern,
    isFresherOrGet
  };
}

function dedupeKeyFromContent(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 120);
}

/**
 * Determine whether a manual_review_required post is safe and high-signal enough
 * to enter the [MANUAL REVIEW] preview queue (never auto-emailed to recruiters).
 */
function isSafeForManualReviewPreview(evalRes, cleaned) {
  if (!ENABLE_MANUAL_REVIEW_PREVIEWS) return false;
  if (!RE_TECH_SIGNAL.test(cleaned)) return false;
  if (evalRes.reviewFlags.some(f => f.startsWith('Location not clearly India'))) return false;
  if (evalRes.expMax !== null && evalRes.expMax > MANUAL_REVIEW_MAX_YEARS) {
    // Allow 0-3 only if explicitly "freshers", block broad 0-10 or 1-3 ranges
    if (!(evalRes.expMin === 0 && evalRes.expMax <= 3 && /\bfresher/i.test(cleaned))) {
      return false;
    }
  }
  return true;
}

function runJobFitFilter(allInputs, staticDataRef) {
  const clearFitCandidates = [];
  const manualPreviewCandidates = [];
  const rejected = [];
  const manualReviewJobs = [];
  const skippedDetails = [];
  let passedJobFitBeforeEmail = 0;

  for (const item of (allInputs || [])) {
    const j = item && item.json ? item.json : {};
    if (j.__emptyDataset) continue;

    const content = String(j.content || '');
    const cleaned = normalizeText(content);
    const postUrl = String(j.linkedinUrl || j.url || '');
    const ev = evaluateJobPost(j);

    if (ev.reason) {
      rejected.push(ev.reason);
      skippedDetails.push({
        jobTitle: ev.jobTitle || 'Untitled Post',
        reason: ev.reason,
        postUrl,
      });
      continue;
    }

    passedJobFitBeforeEmail++;
    const verifiedCompany = extractVerifiedCompany(content);
    const isIndiaOrRemote = ev.isIndia || ev.isGlobalRemote;
    const stackMatches = (cleaned.match(RE_TARGET_STACK) || []).length;
    const relevanceScore = (isIndiaOrRemote ? 50 : 0) + Math.min(stackMatches, 10) * 5 + (ev.isFresherOrGet ? 10 : 0) + (ev.inlineEmail ? 15 : 0);

    const hasInlineEmail = Boolean(ev.inlineEmail);
    const hasApplyUrl = ev.externalApplyUrls.length > 0;

    if (!hasInlineEmail && !hasApplyUrl) {
      rejected.push('no_email_or_apply_link');
      skippedDetails.push({
        jobTitle: ev.jobTitle || 'Untitled Post',
        reason: 'no_email_or_apply_link',
        postUrl,
      });
      continue;
    }

    if (ev.reviewFlags.length > 0) {
      const reviewReasonText = ev.reviewFlags.join('; ');
      const canPreview = isSafeForManualReviewPreview(ev, cleaned);
      manualReviewJobs.push({
        jobTitle: ev.jobTitle || 'Untitled Post',
        verifiedCompany,
        postUrl,
        emailHint: ev.inlineEmail || (hasApplyUrl ? ('URL: ' + ev.externalApplyUrls[0]) : ''),
        reviewStatus: 'manual_review_required',
        previewQueued: canPreview,
        reviewReasons: reviewReasonText,
      });

      if (!canPreview) {
        skippedDetails.push({
          jobTitle: ev.jobTitle || 'Untitled Post',
          reason: 'manual_review_required: ' + reviewReasonText,
          postUrl,
        });
        continue;
      }

      manualPreviewCandidates.push({
        json: {
          ...j,
          jobTitle: ev.jobTitle,
          verifiedCompany,
          expMin: ev.expMin,
          expMax: ev.expMax,
          expLabel: ev.expLabel,
          locationPriority: isIndiaOrRemote ? 'india_or_global_remote' : 'remote_verify_india',
          relevanceScore,
          isInternship: ev.isIntern,
          isFresherOrGet: ev.isFresherOrGet,
          hasInlineEmail,
          needsCareerLookup: !hasInlineEmail,
          candidateUrls: ev.externalApplyUrls,
          eligibilityStatus: 'manual_review_required',
          eligibilityNote: reviewReasonText,
          dedupeKey: dedupeKeyFromContent(content),
        },
      });
      continue;
    }

    clearFitCandidates.push({
      json: {
        ...j,
        jobTitle: ev.jobTitle,
        verifiedCompany,
        expMin: ev.expMin,
        expMax: ev.expMax,
        expLabel: ev.expLabel,
        locationPriority: isIndiaOrRemote ? 'india_or_global_remote' : 'unclear',
        relevanceScore: relevanceScore + 25,
        isInternship: ev.isIntern,
        isFresherOrGet: ev.isFresherOrGet,
        hasInlineEmail,
        needsCareerLookup: !hasInlineEmail,
        candidateUrls: ev.externalApplyUrls,
        eligibilityStatus: 'clear_fresher_fit',
        eligibilityNote: '',
        dedupeKey: dedupeKeyFromContent(content),
      },
    });
  }

  clearFitCandidates.sort((a, b) => (b.json.relevanceScore || 0) - (a.json.relevanceScore || 0));
  manualPreviewCandidates.sort((a, b) => (b.json.relevanceScore || 0) - (a.json.relevanceScore || 0));

  const boundedManualPreviews = manualPreviewCandidates.slice(0, MAX_MANUAL_REVIEW_PREVIEWS);
  const droppedManual = manualPreviewCandidates.slice(MAX_MANUAL_REVIEW_PREVIEWS);
  for (const dm of droppedManual) {
    skippedDetails.push({
      jobTitle: dm.json.jobTitle || 'Untitled Post',
      reason: 'manual_review_cap_reached: ' + (dm.json.eligibilityNote || ''),
      postUrl: dm.json.linkedinUrl || dm.json.url || '',
    });
  }

  const kept = [...clearFitCandidates, ...boundedManualPreviews];
  const counts = rejected.reduce((a, r) => { a[r] = (a[r] || 0) + 1; return a; }, {});

  if (staticDataRef) {
    staticDataRef.runStats = staticDataRef.runStats || {};
    staticDataRef.runStats.filterKept = passedJobFitBeforeEmail;
    staticDataRef.runStats.filterKeptWithEmail = kept.filter(k => k.json.hasInlineEmail).length;
    staticDataRef.runStats.filterKeptForLookup = kept.filter(k => k.json.needsCareerLookup).length;
    staticDataRef.runStats.filterRejected = rejected.length;
    staticDataRef.runStats.filterRejectedReasons = counts;
    staticDataRef.runStats.manualReviewJobs = (staticDataRef.runStats.manualReviewJobs || []).concat(manualReviewJobs);
    staticDataRef.runStats.reviewFlaggedCount = manualReviewJobs.length;
    staticDataRef.runStats.skippedJobs = (staticDataRef.runStats.skippedJobs || []).concat(skippedDetails);
    if (kept.length === 0) {
      staticDataRef.runStats.eligibleCount = 0;
    }
  }

  return { kept, rejected, counts, manualReviewJobs, skippedDetails, passedJobFitBeforeEmail };
}

// n8n Code node execution vs standalone module testing
if (typeof $input !== 'undefined' && $input && typeof $input.all === 'function') {
  const allInputs = $input.all();
  let stat = null;
  try {
    if (typeof $getWorkflowStaticData === 'function') {
      stat = $getWorkflowStaticData('global');
      stat.runStats = stat.runStats || {};
      try {
        const preDedupe = $('Code in JavaScript25').all().filter(x => !x.json.__emptyDataset).length;
        stat.runStats.withinRunDupesRemoved = Math.max(0, preDedupe - allInputs.length);
      } catch (err) {}
    }
  } catch (e) {}

  const res = runJobFitFilter(allInputs, stat);
  console.log('JOB FILTER: candidates=' + res.kept.length + ' (inline=' + res.kept.filter(x => x.json.hasInlineEmail).length + ', lookup=' + res.kept.filter(x => x.json.needsCareerLookup).length + '), manualReview=' + res.manualReviewJobs.length + ', rejected=' + res.rejected.length);
  console.log('rejected: ' + JSON.stringify(res.counts));

  if (res.kept.length === 0) {
    return [{ json: { __noEligibleJobs: true } }];
  }
  return res.kept;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    runJobFitFilter,
    evaluateJobPost,
    parseMultiRoleBlocks,
    extractHostnameRegex,
    extractExternalApplyUrls,
    extractYearsRanges,
    isSafeForManualReviewPreview
  };
}

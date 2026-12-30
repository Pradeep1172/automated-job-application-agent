const dns = require('dns').promises;
const net = require('net');

const REQUEST_TIMEOUT_MS = 5000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 4;
const MAX_URLS_PER_POST = 2;
const USER_AGENT = 'AutomatedJobAgent-CareerLookup/1.0 (+local-personal-use)';

const SOCIAL_OR_NON_APPLY_HOSTS = new Set([
  'linkedin.com', 'www.linkedin.com', 'licdn.com', 'static.licdn.com',
  'whatsapp.com', 'chat.whatsapp.com', 'wa.me', 'api.whatsapp.com',
  't.me', 'telegram.me', 'telegram.org',
  'youtube.com', 'www.youtube.com', 'youtu.be',
  'instagram.com', 'www.instagram.com',
  'twitter.com', 'x.com', 'facebook.com', 'www.facebook.com',
  'github.com', 'gist.github.com',
  'medium.com', 'linktr.ee', 'bit.ly', 'tinyurl.com'
]);

const ATS_HOSTS = [
  'myworkdayjobs.com', 'workday.com', 'greenhouse.io', 'boards.greenhouse.io',
  'job-boards.greenhouse.io', 'jobs.lever.co', 'lever.co', 'jobs.ashbyhq.com',
  'ashbyhq.com', 'smartrecruiters.com', 'jobs.smartrecruiters.com', 'icims.com',
  'taleo.net', 'successfactors.com', 'darwinbox.in', 'keka.com', 'zohorecruit.com',
  'zohorecruit.in', 'rippling.com', 'ats.rippling.com', 'bamboohr.com', 'workable.com',
  'apply.workable.com', 'recruitee.com', 'breezy.hr', 'wellfound.com', 'naukri.com',
  'foundit.in', 'instahyre.com', 'internshala.com', 'unstop.com', 'cutshort.io',
  'hirist.tech', 'ambitionbox.com', 'indeed.com', 'in.indeed.com', 'glassdoor.com',
  'glassdoor.co.in', 'ziprecruiter.com', 'forms.gle', 'docs.google.com', 'typeform.com',
  'airtable.com'
];

const AGGREGATOR_HOSTS = [
  'jobjunction4u.com', 'devlaunchpad.in', 'devlaunchpad.com', 'joblaggayi.com',
  'hireeing.com', 'toolchowk.com', 'fresheropenings.com', 'freshersnow.com',
  'offcampusjobs4u.com', 'prepinsta.com', 'careerscloud.in', 'geeksgod.com',
  'talentbattle.in', 'freshersworld.com', 'timesjobs.com', 'shine.com',
  'apna.co', 'placementindia.com'
];

const BLOCKED_EMAIL_DOMAINS = new Set([
  'sentry.io', 'ingest.sentry.io', 'wixpress.com', 'example.com', 'domain.com',
  'yourdomain.com', 'email.com', 'test.com', 'localhost', 'w3.org', 'schema.org',
  'gravatar.com', 'cloudflare.com', 'linkedin.com', 'licdn.com', 'whatsapp.com',
  'google.com', 'gstatic.com', 'googleapis.com', 'facebook.com', 'instagram.com'
]);

const REJECTED_EMAIL_PREFIXES = /^(no-?reply|donotreply|do-not-reply|support|help|privacy|legal|security|abuse|billing|sales|marketing|press|media|admin|webmaster|postmaster|mailer-daemon|newsletter|notifications?)@/i;
const PREFERRED_HIRING_PREFIXES = /^(careers?|hr|jobs?|hiring|talent|recruit(?:ment|ing|er)?|people|campus|internships?|interns?|apply|workwithus|joinus)@/i;
const CONDITIONAL_CONTACT_PREFIXES = /^(info|hello|contact|team|connect|office|founders?)@/i;

/** Check whether an IPv4/IPv6 string points to private, loopback, link-local, or reserved space. */
function isPrivateOrReservedIp(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (clean.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(clean.slice(7));
  }
  const v = net.isIP(clean);
  if (v === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(clean)) return true;
    return false;
  }
  return true;
}

/** Extract lowercased root domain (simple eTLD+1 heuristic handling common multi-part ccTLDs). */
function getRootDomain(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\.+|\.+$/g, '');
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  if (/^(co|ac|org|net|gov|edu)\.(in|uk|au|nz|jp|sg|za)$/i.test(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function hostMatchesList(hostname, list) {
  const host = String(hostname || '').toLowerCase();
  const root = getRootDomain(host);
  return list.some(item => host === item || host.endsWith('.' + item) || root === item);
}

/** Validate URL scheme, reject local/internal hostnames, and verify DNS does not resolve to private IPs. */
async function assertSafePublicUrl(rawUrl, lookupFn = (h) => dns.lookup(h, { all: true })) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (e) {
    throw new Error('Invalid URL syntax');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Blocked non-HTTP(S) protocol: ' + parsed.protocol);
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    throw new Error('Blocked local/internal hostname: ' + host);
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Blocked private/reserved literal IP: ' + host);
    }
    return parsed;
  }
  const records = await lookupFn(host);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('DNS lookup returned no addresses for ' + host);
  }
  for (const rec of records) {
    const addr = rec && rec.address ? rec.address : rec;
    if (isPrivateOrReservedIp(addr)) {
      throw new Error('Blocked private/reserved DNS IP for ' + host + ': ' + addr);
    }
  }
  return parsed;
}

async function readBoundedText(response, maxBytes = MAX_HTML_BYTES) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const txt = await response.text();
    return txt.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        if (remaining <= 0) break;
        chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
        total += Math.min(value.byteLength, remaining);
        if (total >= maxBytes) break;
      }
    }
  } finally {
    try { await reader.cancel(); } catch (e) {}
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
}

function extractLnkdInInterstitialTarget(html) {
  const candidates = [];
  const regex = /href=["'](https?:\/\/[^"']+)["']/gi;
  let m;
  while ((m = regex.exec(html)) !== null) {
    const u = m[1].replace(/&amp;/g, '&');
    try {
      const h = new URL(u).hostname.toLowerCase();
      if (!/linkedin\.com$|licdn\.com$|lnkd\.in$/i.test(getRootDomain(h))) {
        candidates.push(u);
      }
    } catch (e) {}
  }
  return candidates[0] || '';
}

/** Safely fetch a URL following up to MAX_REDIRECTS while checking SSRF on every hop. */
async function fetchPageSafe(startUrl, { fetchFn = global.fetch, lookupFn } = {}) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertSafePublicUrl(currentUrl, lookupFn);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let resp;
    try {
      resp = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'
        }
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get('location') : '';
      if (!loc) throw new Error('Redirect without Location header');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    const html = await readBoundedText(resp, MAX_HTML_BYTES);
    const host = new URL(currentUrl).hostname.toLowerCase();
    if (host === 'lnkd.in') {
      const nextUrl = extractLnkdInInterstitialTarget(html);
      if (nextUrl && hop < MAX_REDIRECTS) {
        currentUrl = nextUrl;
        continue;
      }
    }
    return { finalUrl: currentUrl, status: resp.status, html };
  }
  throw new Error('Too many redirects');
}

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function checkPageDisqualifiers(pageText) {
  const txt = String(pageText || '');
  if (!txt) return '';
  if (/\b(us\s+citizens?\s+only|u\.s\.\s+citizens?\s+only|us\s+residents?\s+only|united\s+states\s+only|must\s+reside\s+in\s+(?:the\s+)?(?:us|u\.s\.|united\s+states|canada|uk|europe|eu)|authorized\s+to\s+work\s+in\s+the\s+(?:united\s+states|u\.s\.|us)|eligible\s+to\s+work\s+in\s+the\s+(?:united\s+states|u\.s\.|us)|must\s+be\s+legally\s+authorized\s+to\s+work\s+in\s+the\s+(?:united\s+states|us)|no\s+visa\s+sponsorship.*(?:united\s+states|u\.s\.)|corp[\s-]to[\s-]corp|\bc2c\s+only\b|green\s+card\s+holders?\s+only)\b/i.test(txt)) {
    return 'us_or_c2c_work_auth_ineligible_on_page';
  }
  if (!/\b(india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|worldwide|work\s+from\s+anywhere)\b/i.test(txt) &&
      /\b(remote\s*[-–(:/]\s*(?:us|usa|u\.s\.|canada|uk|europe|eu|est\s+only)|work\s+authorization\s+in\s+(?:the\s+)?(?:us|united\s+states|canada|uk))\b/i.test(txt)) {
    return 'non_india_remote_on_page';
  }
  if (/\b(registration\s+fee|training\s+fee|course\s+fee|security\s+deposit|pay\s+after\s+placement)\b/i.test(txt)) {
    return 'non_genuine_fee_or_scam_on_page';
  }
  const hasFresherOrZeroTwo = /\b(fresher|freshers|0[\s\-–]+to[\s\-–]+[12]|0[\s\-–]+[12]\s*(?:yrs?|years?)|graduate|entry[\s-]?level)\b/i.test(txt);
  const expMatches = [...txt.matchAll(/\b(\d+)\s*\+\s*(?:yrs?|years?)\s+(?:of\s+)?(?:experience|exp)?\b/gi)];
  const minExplicit = expMatches.map(m => Number(m[1])).filter(n => Number.isFinite(n));
  if (!hasFresherOrZeroTwo && minExplicit.some(n => n >= 2)) {
    const highest = Math.max(...minExplicit);
    return `mandatory_${highest}plus_years_on_page`;
  }
  return '';
}

function extractOutboundApplyFromAggregator(html, currentHost) {
  const links = [];
  const anchorRegex = /<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRegex.exec(html)) !== null) {
    const href = m[1].replace(/&amp;/g, '&');
    const anchorText = stripHtmlToText(m[2]).toLowerCase();
    try {
      const h = new URL(href).hostname.toLowerCase();
      if (h === currentHost || hostMatchesList(h, [...SOCIAL_OR_NON_APPLY_HOSTS]) || hostMatchesList(h, AGGREGATOR_HOSTS)) {
        continue;
      }
      const score = /apply|career|job|official|register/i.test(anchorText) ? 10 : 1;
      links.push({ href, score });
    } catch (e) {}
  }
  links.sort((a, b) => b.score - a.score);
  return links[0] ? links[0].href : '';
}

/** Pick the safest official hiring email from a verified company page (blocking aggregators & noise). */
function extractBestCompanyEmail({ html, pageText, pageUrl, companyName }) {
  const pageHost = new URL(pageUrl).hostname.toLowerCase();
  const pageRoot = getRootDomain(pageHost);
  if (hostMatchesList(pageHost, AGGREGATOR_HOSTS) || hostMatchesList(pageHost, ATS_HOSTS) || hostMatchesList(pageHost, [...SOCIAL_OR_NON_APPLY_HOSTS])) {
    return { email: '', reason: 'non_company_host' };
  }

  const rawCandidates = [];
  const mailtoRegex = /mailto:([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi;
  let mm;
  while ((mm = mailtoRegex.exec(html)) !== null) {
    rawCandidates.push({ email: mm[1].toLowerCase(), source: 'mailto', idx: mm.index });
  }
  const textRegex = /\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/gi;
  let tm;
  while ((tm = textRegex.exec(pageText)) !== null) {
    rawCandidates.push({ email: tm[1].toLowerCase(), source: 'text', idx: tm.index });
  }

  const companyTokens = String(companyName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !/^(pvt|ltd|inc|llc|tech|solutions|india|software|private|limited|global|systems)$/.test(w));

  const seen = new Set();
  const scored = [];
  for (const c of rawCandidates) {
    const email = c.email.trim();
    if (seen.has(email)) continue;
    seen.add(email);
    if (/\.(png|jpe?g|gif|svg|webp|css|js|woff2?|pdf)$/i.test(email)) continue;
    if (REJECTED_EMAIL_PREFIXES.test(email)) continue;

    const domain = email.split('@')[1] || '';
    const emailRoot = getRootDomain(domain);
    if (BLOCKED_EMAIL_DOMAINS.has(domain) || BLOCKED_EMAIL_DOMAINS.has(emailRoot)) continue;
    if (hostMatchesList(domain, AGGREGATOR_HOSTS) || hostMatchesList(domain, ATS_HOSTS)) continue;

    const sameDomain = emailRoot === pageRoot;
    const matchesCompanyToken = companyTokens.some(tok => emailRoot.includes(tok));
    if (!sameDomain && !matchesCompanyToken) continue;

    const isPreferred = PREFERRED_HIRING_PREFIXES.test(email);
    const isConditional = CONDITIONAL_CONTACT_PREFIXES.test(email);
    if (!isPreferred) {
      if (!isConditional || !sameDomain) continue;
      // Conditional contact emails (info@/hello@) require adjacent hiring context
      const ctxSlice = c.source === 'text'
        ? pageText.slice(Math.max(0, c.idx - 120), c.idx + 120)
        : pageText.slice(0, 1200);
      if (!/\b(apply|resume|cv|career|hiring|job|hr|recruitment|vacancy|internship)\b/i.test(ctxSlice)) {
        continue;
      }
    }

    let score = 0;
    if (sameDomain) score += 50;
    if (isPreferred) score += 30;
    if (c.source === 'mailto') score += 10;
    if (/^(careers?|hr|jobs?|hiring)@/i.test(email)) score += 10;
    scored.push({ email, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored[0] ? { email: scored[0].email, reason: 'verified_company_page' } : { email: '', reason: 'no_hiring_email_on_page' };
}

function buildSameDomainFallbacks(finalUrl) {
  const u = new URL(finalUrl);
  const pathLower = u.pathname.toLowerCase();
  const candidates = [];
  if (!/\/(careers?|jobs?)(\/|$)/i.test(pathLower)) {
    candidates.push(`${u.protocol}//${u.host}/careers`);
  }
  if (!/\/contact(\/|$)/i.test(pathLower)) {
    candidates.push(`${u.protocol}//${u.host}/contact`);
  }
  return candidates.slice(0, 2);
}

/**
 * Resolve recruiter email or legitimate ATS portal URL from candidate post links.
 * Strictly read-only HTTP GETs, bounded by MAX_URLS_PER_POST and SSRF protection.
 */
async function resolveCareerEmail(payload = {}, deps = {}) {
  const { skipLookup = false, candidateUrls = [], company = '' } = payload;
  if (skipLookup) {
    return { status: 'skipped_inline_email', email: '', atsUrl: '', finalUrl: '', disqualifierReason: '' };
  }

  const urlsToTry = (Array.isArray(candidateUrls) ? candidateUrls : [])
    .map(u => String(u || '').trim())
    .filter(u => /^https?:\/\//i.test(u))
    .filter(u => {
      try {
        const h = new URL(u).hostname.toLowerCase();
        return !hostMatchesList(h, [...SOCIAL_OR_NON_APPLY_HOSTS]);
      } catch (e) { return false; }
    })
    .slice(0, MAX_URLS_PER_POST);

  if (urlsToTry.length === 0) {
    return { status: 'no_valid_url', email: '', atsUrl: '', finalUrl: '', disqualifierReason: '' };
  }

  let bestAts = null;
  let lastError = '';

  for (const startUrl of urlsToTry) {
    try {
      let page = await fetchPageSafe(startUrl, deps);
      let finalHost = new URL(page.finalUrl).hostname.toLowerCase();

      // If link landed on a job aggregator blog, try at most 1 hop to the primary Apply URL
      if (hostMatchesList(finalHost, AGGREGATOR_HOSTS)) {
        const outbound = extractOutboundApplyFromAggregator(page.html, finalHost);
        if (!outbound) {
          continue;
        }
        page = await fetchPageSafe(outbound, deps);
        finalHost = new URL(page.finalUrl).hostname.toLowerCase();
      }

      const pageText = stripHtmlToText(page.html);
      const disq = checkPageDisqualifiers(pageText);
      if (disq) {
        return {
          status: 'disqualified_by_page',
          email: '',
          atsUrl: '',
          finalUrl: page.finalUrl,
          disqualifierReason: disq
        };
      }

      if (hostMatchesList(finalHost, ATS_HOSTS)) {
        if (!bestAts) {
          bestAts = {
            status: 'ats_portal_only',
            email: '',
            atsUrl: page.finalUrl,
            atsProvider: getRootDomain(finalHost),
            finalUrl: page.finalUrl,
            disqualifierReason: ''
          };
        }
        continue;
      }

      const direct = extractBestCompanyEmail({
        html: page.html,
        pageText,
        pageUrl: page.finalUrl,
        companyName: company
      });
      if (direct.email) {
        return {
          status: 'resolved_email',
          email: direct.email,
          sourceUrl: page.finalUrl,
          finalUrl: page.finalUrl,
          atsUrl: '',
          disqualifierReason: ''
        };
      }

      // Check at most 1-2 fallback paths (/careers, /contact) on the same verified company domain
      const fallbacks = buildSameDomainFallbacks(page.finalUrl);
      for (const fbUrl of fallbacks) {
        try {
          const fbPage = await fetchPageSafe(fbUrl, deps);
          if (fbPage.status >= 400) continue;
          const fbRoot = getRootDomain(new URL(fbPage.finalUrl).hostname.toLowerCase());
          if (fbRoot !== getRootDomain(finalHost)) continue;
          const fbText = stripHtmlToText(fbPage.html);
          const fbDisq = checkPageDisqualifiers(fbText);
          if (fbDisq) {
            return {
              status: 'disqualified_by_page',
              email: '',
              atsUrl: '',
              finalUrl: fbPage.finalUrl,
              disqualifierReason: fbDisq
            };
          }
          const fbRes = extractBestCompanyEmail({
            html: fbPage.html,
            pageText: fbText,
            pageUrl: fbPage.finalUrl,
            companyName: company
          });
          if (fbRes.email) {
            return {
              status: 'resolved_email',
              email: fbRes.email,
              sourceUrl: fbPage.finalUrl,
              finalUrl: fbPage.finalUrl,
              atsUrl: '',
              disqualifierReason: ''
            };
          }
        } catch (e) {}
      }
    } catch (err) {
      lastError = err && err.message ? err.message : String(err);
    }
  }

  if (bestAts) return bestAts;
  return {
    status: lastError && /Blocked|Invalid URL/i.test(lastError) ? 'blocked_unsafe_url' : 'no_email_found',
    email: '',
    atsUrl: '',
    finalUrl: '',
    disqualifierReason: '',
    error: lastError || ''
  };
}

module.exports = {
  resolveCareerEmail,
  assertSafePublicUrl,
  isPrivateOrReservedIp,
  extractBestCompanyEmail,
  checkPageDisqualifiers,
  extractLnkdInInterstitialTarget,
  getRootDomain,
  hostMatchesList,
  ATS_HOSTS,
  AGGREGATOR_HOSTS,
  SOCIAL_OR_NON_APPLY_HOSTS
};

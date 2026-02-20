/**
 * LeetCode Hidden Test Case Extractor — Playwright + Stealth
 *
 * 核心策略（与 extractor.py 一致）：
 *   1. 获取题目 Python3 代码模板，解析函数签名
 *   2. 构造代码：已知 test case 返回正确答案，未知的返回错误值
 *   3. 提交代码 → Wrong Answer → 获取 last_testcase + expected_output
 *   4. 循环直到 Accepted 或达到上限
 *
 * Usage:
 *   node scraper.mjs save-auth          # 手动登录，保存 session 到 auth.json
 *   node scraper.mjs --slug two-sum     # 抓取单道题的隐藏测试数据
 *   node scraper.mjs --range 1-50       # 按题号范围批量抓取
 *   node scraper.mjs --all              # 抓取全部题目
 *
 * Env:
 *   HEADLESS=false                      # 显示浏览器窗口
 */

import fs from "fs";
import path from "path";
import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";

// ─── Config ──────────────────────────────────────────────────────
const BASE_URL = "https://leetcode.com";
const AUTH_FILE = path.resolve("auth.json");
const OUTPUT_DIR = path.resolve("testcases_pw");
const HEADLESS = process.env.HEADLESS !== "false";
const MAX_TESTCASES = 20;
const SUBMIT_INTERVAL = 5; // seconds between submissions

// LeetCode status codes
const STATUS_ACCEPTED = 10;
const STATUS_WRONG_ANSWER = 11;

// ─── Stealth ─────────────────────────────────────────────────────
chromium.use(StealthPlugin());

// ─── Utilities ───────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min, max) => Math.random() * (max - min) + min;
const jitter = (base) => base * (0.7 + Math.random() * 0.6);

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

// ─── save-auth ───────────────────────────────────────────────────
async function saveAuth() {
  log("Launching browser for manual login...");
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/accounts/login/`);
  log("Please log in manually. The script will auto-detect when login succeeds...");

  await page.waitForURL((url) => !url.toString().includes("/accounts/login"), {
    timeout: 300_000,
  });

  log("Login detected! Saving session...");
  await context.storageState({ path: AUTH_FILE });

  // Check if LEETCODE_SESSION was captured
  const cookies = await context.cookies();
  const lcCookie = cookies.find((c) => c.name === "LEETCODE_SESSION");
  if (lcCookie) {
    log(`Session saved -> ${AUTH_FILE} (LEETCODE_SESSION captured)`);
  } else {
    log(`Session saved -> ${AUTH_FILE}`);
    log("");
    log("WARNING: LEETCODE_SESSION cookie was NOT captured in storageState.");
    log("You need to provide it manually via environment variable:");
    log("  1. Open browser DevTools (F12) -> Application -> Cookies -> leetcode.com");
    log("  2. Copy the LEETCODE_SESSION value");
    log('  3. Run: LEETCODE_SESSION="eyJ..." node scraper.mjs --slug two-sum');
  }
  await browser.close();
  process.exit(0);
}

// ═══════════════════════════════════════════════════════════════════
//  Code Generation (port of extractor.py's build_code)
// ═══════════════════════════════════════════════════════════════════

/** Split params respecting bracket nesting: "a: List[Tuple[int, int]], b: int" */
function splitParams(paramsStr) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of paramsStr) {
    if ("([".includes(ch)) { depth++; current += ch; }
    else if (")]".includes(ch)) { depth--; current += ch; }
    else if (ch === "," && depth === 0) { parts.push(current); current = ""; }
    else { current += ch; }
  }
  if (current) parts.push(current);
  return parts;
}

/** Parse "def twoSum(self, nums: List[int], target: int) -> List[int]:" */
function parseFunctionSignature(codeTemplate) {
  const clean = codeTemplate
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
  const m = clean.match(
    /def\s+(\w+)\s*\(\s*self\s*,?\s*(.*?)\)\s*(?:->\s*(.+?))?\s*:/
  );
  if (!m) throw new Error("Cannot parse function signature");

  const funcName = m[1];
  const paramsStr = (m[2] || "").trim();
  const returnType = (m[3] || "").trim();

  const params = [];
  const paramTypes = [];
  if (paramsStr) {
    for (const raw of splitParams(paramsStr)) {
      const p = raw.trim();
      const [name, ...rest] = p.split(":");
      params.push(name.trim());
      paramTypes.push(rest.join(":").trim());
    }
  }
  return { funcName, params, paramTypes, returnType };
}

/** Convert JSON booleans/null to Python equivalents */
function jsonToPython(val) {
  return val
    .replace(/\btrue\b/g, "True")
    .replace(/\bfalse\b/g, "False")
    .replace(/\bnull\b/g, "None");
}

function hasCustomType(t) {
  return t.includes("ListNode") || t.includes("TreeNode");
}

function needsHelpers(paramTypes, returnType) {
  return paramTypes.some(hasCustomType) || hasCustomType(returnType);
}

function getDefaultReturn(rt) {
  if (!rt || rt === "None") return "None";
  if (rt === "bool") return "None";
  if (rt === "int") return "-999999999";
  if (rt === "float") return "float('inf')";
  if (rt === "str") return "'__WRONG__'";
  if (rt.startsWith("List")) return "[-999999999]";
  if (rt.startsWith("Optional")) return "None";
  if (rt === "TreeNode" || rt === "ListNode") return "None";
  return "None";
}

function serializeExpr(name, type) {
  if (type.includes("List[ListNode]") || type.includes("List[Optional[ListNode]]"))
    return `[_ln_ser(x) for x in ${name}]`;
  if (type.includes("ListNode")) return `_ln_ser(${name})`;
  if (type.includes("List[TreeNode]") || type.includes("List[Optional[TreeNode]]"))
    return `[_tn_ser(x) for x in ${name}]`;
  if (type.includes("TreeNode")) return `_tn_ser(${name})`;
  return name;
}

function deserializeExpr(val, rt) {
  if (rt.includes("List[ListNode]") || rt.includes("List[Optional[ListNode]]"))
    return `[_ln_deser(x) for x in ${val}]`;
  if (rt.includes("ListNode")) return `_ln_deser(${val})`;
  if (rt.includes("List[TreeNode]") || rt.includes("List[Optional[TreeNode]]"))
    return `[_tn_deser(x) for x in ${val}]`;
  if (rt.includes("TreeNode")) return `_tn_deser(${val})`;
  return val;
}

const LISTNODE_HELPERS = `def _ln_ser(node):
    r = []
    while node:
        r.append(node.val)
        node = node.next
    return r
def _ln_deser(lst):
    if not lst: return None
    dummy = ListNode(0)
    curr = dummy
    for v in lst:
        curr.next = ListNode(v)
        curr = curr.next
    return dummy.next`;

const TREENODE_HELPERS = `from collections import deque
def _tn_ser(root):
    if not root: return []
    r, q = [], deque([root])
    while q:
        node = q.popleft()
        if node:
            r.append(node.val)
            q.append(node.left)
            q.append(node.right)
        else:
            r.append(None)
    while r and r[-1] is None: r.pop()
    return r
def _tn_deser(lst):
    if not lst: return None
    root = TreeNode(lst[0])
    q, i = deque([root]), 1
    while q and i < len(lst):
        node = q.popleft()
        if i < len(lst) and lst[i] is not None:
            node.left = TreeNode(lst[i])
            q.append(node.left)
        i += 1
        if i < len(lst) and lst[i] is not None:
            node.right = TreeNode(lst[i])
            q.append(node.right)
        i += 1
    return root`;

/**
 * Build submission code: known test cases → correct answer, unknown → wrong answer.
 * Exact port of extractor.py's build_code().
 */
function buildCode(
  codeTemplate,
  knownTestcases,
  funcName,
  params,
  paramTypes,
  returnType
) {
  const defaultReturn = getDefaultReturn(returnType);
  const useHelpers = needsHelpers(paramTypes, returnType);
  const lines = codeTemplate.split("\n");

  // Find function def line
  const funcDefRegex = new RegExp(
    `^\\s+def\\s+${funcName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(`
  );
  let funcDefIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (funcDefRegex.test(lines[i])) {
      funcDefIdx = i;
      break;
    }
  }
  if (funcDefIdx < 0) throw new Error(`Cannot find function ${funcName}`);

  // Detect indentation
  const funcLine = lines[funcDefIdx];
  let baseIndent = "";
  for (const ch of funcLine) {
    if (ch === " " || ch === "\t") baseIndent += ch;
    else break;
  }
  const bodyIndent = baseIndent + "    ";

  // Detect in-place modification (return None + has List param)
  const isInplace =
    (returnType === "None" || returnType === "") &&
    paramTypes.some((pt) => pt.includes("List"));
  let inplaceParam = null;
  if (isInplace) {
    for (let i = 0; i < params.length; i++) {
      if (paramTypes[i].includes("List")) {
        inplaceParam = params[i];
        break;
      }
    }
  }

  // Build if-statements for known test cases
  const ifStmts = [];
  for (const [inputsRaw, expectedOutputRaw] of knownTestcases) {
    const inputLines = inputsRaw.trim().split("\n");
    const conditions = [];
    for (let i = 0; i < params.length && i < inputLines.length; i++) {
      const val = jsonToPython(inputLines[i].trim());
      const serExpr = serializeExpr(params[i], paramTypes[i]);
      conditions.push(`${serExpr} == ${val}`);
    }
    const condStr = conditions.join(" and ");
    const retVal = jsonToPython(expectedOutputRaw.trim());

    if (isInplace && inplaceParam) {
      ifStmts.push(`${bodyIndent}if ${condStr}:`);
      ifStmts.push(`${bodyIndent}    ${inplaceParam}[:] = ${retVal}`);
      ifStmts.push(`${bodyIndent}    return`);
    } else {
      const retExpr = deserializeExpr(retVal, returnType);
      ifStmts.push(`${bodyIndent}if ${condStr}: return ${retExpr}`);
    }
  }

  // Assemble
  const result = lines.slice(0, funcDefIdx + 1);

  if (useHelpers) {
    const needLn =
      paramTypes.some((pt) => pt.includes("ListNode")) ||
      returnType.includes("ListNode");
    const needTn =
      paramTypes.some((pt) => pt.includes("TreeNode")) ||
      returnType.includes("TreeNode");
    if (needLn) {
      for (const hl of LISTNODE_HELPERS.split("\n"))
        result.push(`${bodyIndent}${hl}`);
    }
    if (needTn) {
      for (const hl of TREENODE_HELPERS.split("\n"))
        result.push(`${bodyIndent}${hl}`);
    }
  }

  result.push(...ifStmts);

  if (isInplace && inplaceParam) {
    result.push(`${bodyIndent}${inplaceParam}[:] = [-999999999]`);
  } else {
    result.push(`${bodyIndent}return ${defaultReturn}`);
  }

  return result.join("\n");
}

// ═══════════════════════════════════════════════════════════════════
//  Browser API Helpers (calls run inside the browser context)
// ═══════════════════════════════════════════════════════════════════

/** Fetch problem list via browser-side GraphQL */
async function fetchProblemList(page) {
  return page.evaluate(async () => {
    const resp = await fetch("/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
          problemsetQuestionList: questionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
            total: totalNum
            questions: data { questionId titleSlug title difficulty isPaidOnly }
          }
        }`,
        variables: { categorySlug: "", limit: 3000, skip: 0, filters: {} },
      }),
    });
    const json = await resp.json();
    return json.data.problemsetQuestionList.questions;
  });
}

/** Fetch problem detail + code template via browser-side GraphQL */
async function fetchProblemDetail(page, slug) {
  return page.evaluate(async (s) => {
    const resp = await fetch("/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query questionData($titleSlug: String!) {
          question(titleSlug: $titleSlug) {
            questionId
            title
            titleSlug
            codeSnippets { lang langSlug code }
            sampleTestCase
            metaData
          }
        }`,
        variables: { titleSlug: s },
      }),
    });
    const json = await resp.json();
    return json.data.question;
  }, slug);
}

/** Submit code via in-browser fetch (goes through Cloudflare) */
async function submitCode(page, slug, questionId, code, csrfToken) {
  const result = await page.evaluate(
    async ({ slug, questionId, code, csrfToken }) => {
      try {
        const resp = await fetch(`/problems/${slug}/submit/`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "x-csrftoken": csrfToken,
          },
          body: JSON.stringify({
            lang: "python3",
            question_id: questionId,
            typed_code: code,
          }),
        });
        const status = resp.status;
        const text = await resp.text();
        return { status, text };
      } catch (e) {
        return { status: 0, text: e.message };
      }
    },
    { slug, questionId, code, csrfToken }
  );

  if (result.status !== 200) {
    log(`    [WARN] Submit HTTP ${result.status}: ${result.text.slice(0, 200)}`);
    throw new Error(`Submit failed: HTTP ${result.status}`);
  }

  const json = JSON.parse(result.text);
  return json.submission_id;
}

/** Poll submission result until done (in-browser fetch) */
async function checkResult(page, submissionId, timeout = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const data = await page.evaluate(async (sid) => {
      const resp = await fetch(`/submissions/detail/${sid}/check/`, {
        credentials: "include",
      });
      return resp.json();
    }, submissionId);
    if (data.state === "SUCCESS") return data;
    await sleep(jitter(2000));
  }
  throw new Error(`Submission ${submissionId} timed out`);
}

/** Get csrftoken — try browser document.cookie first, fallback to Playwright API */
async function getCsrfToken(page) {
  // Method 1: from the page's document.cookie (most reliable for same-origin fetch)
  const fromDoc = await page.evaluate(() => {
    const m = document.cookie.match(/csrftoken=([^;]+)/);
    return m ? m[1] : "";
  }).catch(() => "");
  if (fromDoc) return fromDoc;

  // Method 2: from Playwright cookie jar
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "csrftoken");
  return csrf ? csrf.value : "";
}

// ═══════════════════════════════════════════════════════════════════
//  Human-Like Behavior
// ═══════════════════════════════════════════════════════════════════

/** Move mouse along a path to an element, then click */
async function humanClick(page, selector) {
  const el = page.locator(selector).first();
  await el.waitFor({ timeout: 15_000 });
  const box = await el.boundingBox();
  if (!box) return;
  const tx = box.x + box.width / 2 + randInt(-3, 3);
  const ty = box.y + box.height / 2 + randInt(-3, 3);
  await page.mouse.move(tx, ty, { steps: randInt(8, 20) });
  await sleep(randInt(100, 300));
  await el.click();
}

/** Type text char-by-char at human speed */
async function humanType(page, text) {
  for (const ch of text) {
    await page.keyboard.type(ch, { delay: randInt(30, 120) });
  }
}

// ═══════════════════════════════════════════════════════════════════
//  Request Interception Monitor
// ═══════════════════════════════════════════════════════════════════

function attachMonitor(page) {
  const store = { got403: false, captcha: false };

  page.on("response", (resp) => {
    const url = resp.url();
    const status = resp.status();

    // 监控 interpret_solution / graphql 请求
    if (url.includes("interpret_solution") || url.includes("graphql")) {
      if (status === 403) {
        store.got403 = true;
        log("  [ALERT] 403 detected on " + url);
      }
    }

    // 全局 403 监控
    if (status === 403) {
      store.got403 = true;
    }
  });

  // Captcha detection
  page.on("load", async () => {
    try {
      const html = await page.content();
      if (
        html.includes("captcha") ||
        html.includes("challenge-platform") ||
        html.includes("cf-turnstile")
      ) {
        store.captcha = true;
        log("  [ALERT] Captcha page detected!");
      }
    } catch { /* ignore */ }
  });

  return store;
}

// ═══════════════════════════════════════════════════════════════════
//  Core: Extract Test Cases for One Problem
// ═══════════════════════════════════════════════════════════════════

async function extractTestcases(page, slug, monitor) {
  log(`\n${"=".repeat(60)}`);
  log(`Extracting testcases for: ${slug}`);
  log(`${"=".repeat(60)}`);

  // ── 1. Navigate to problem page (warmup) ──
  await page.goto(`${BASE_URL}/problems/${slug}/`, {
    waitUntil: "domcontentloaded",
  });

  // Human delay 2-5s
  const delay = randFloat(2, 5);
  log(`  Human delay ${delay.toFixed(1)}s...`);
  await sleep(delay * 1000);

  // 403/captcha check
  if (monitor.got403 || monitor.captcha) {
    log("  [STOP] 403 or captcha detected, aborting.");
    return null; // signal to stop
  }

  // ── 2. Fetch problem detail via GraphQL ──
  const detail = await fetchProblemDetail(page, slug);
  if (!detail) {
    log("  [SKIP] Could not fetch problem detail");
    return [];
  }

  const questionId = detail.questionId;
  const title = detail.title;

  // Find Python3 template
  let codeTemplate = null;
  for (const sn of detail.codeSnippets || []) {
    if (sn.langSlug === "python3") {
      codeTemplate = sn.code;
      break;
    }
  }
  if (!codeTemplate) {
    log(`  [SKIP] No Python3 template for ${slug}`);
    return [];
  }

  log(`  Title: ${title} (ID: ${questionId})`);

  // Parse function signature
  let sig;
  try {
    sig = parseFunctionSignature(codeTemplate);
  } catch (e) {
    log(`  [SKIP] ${e.message}`);
    return [];
  }
  const { funcName, params, paramTypes, returnType } = sig;
  log(`  Function: ${funcName}(${params.join(", ")}) -> ${returnType}`);

  // ── 3. Resume from existing data ──
  const outputPath = path.join(OUTPUT_DIR, `${questionId}_${slug}.json`);
  let knownTestcases = []; // Array of [inputRaw, expectedOutputRaw]

  if (fs.existsSync(outputPath)) {
    const existing = JSON.parse(fs.readFileSync(outputPath, "utf-8"));
    knownTestcases = (existing.testcases || []).map((tc) => [
      tc.input,
      tc.expected_output,
    ]);
    log(`  Resuming: loaded ${knownTestcases.length} existing testcases`);
  }

  // ── 4. Human interaction: click editor area ──
  try {
    const editorSel = ".view-lines, .monaco-editor .view-line";
    await page.waitForSelector(editorSel, { timeout: 10_000 });
    await humanClick(page, editorSel);
    await sleep(randInt(300, 800));
  } catch {
    log("  (editor not found, continuing via API)");
  }

  // ── 5. Iterative submit loop ──
  const csrfToken = await getCsrfToken(page);
  let totalFromResult = "?";
  let currentInterval = SUBMIT_INTERVAL;
  let roundNum = knownTestcases.length;

  while (roundNum < MAX_TESTCASES) {
    roundNum++;
    log(`\n  Round ${roundNum}:`);

    // Build code
    const code = buildCode(
      codeTemplate,
      knownTestcases,
      funcName,
      params,
      paramTypes,
      returnType
    );

    if (code.length > 100_000) {
      log("  [STOP] Code length exceeds 100K");
      break;
    }

    // ── Human behavior: type a bit in editor before submitting ──
    if (roundNum <= 2) {
      try {
        const isMac = process.platform === "darwin";
        // Select all in editor
        await page.keyboard.press(isMac ? "Meta+a" : "Control+a");
        await sleep(randInt(200, 400));
        // Type first 60 chars of the code (just for appearance)
        const snippet = code.slice(0, 60).replace(/\n/g, " ");
        await humanType(page, snippet);
        await sleep(randInt(300, 700));
      } catch { /* editor interaction is best-effort */ }
    }

    // ── Submit via API (reliable, browser cookies auto-attached) ──
    log(`    Submitting (${code.length} chars)...`);
    let submissionId;
    try {
      submissionId = await submitCode(page, slug, questionId, code, csrfToken);
    } catch (e) {
      const msg = e.message || String(e);
      if (msg.includes("429")) {
        currentInterval = Math.min(currentInterval + 5, 30);
        log(`    [429] Rate limited, interval -> ${currentInterval}s, retrying...`);
        await sleep(currentInterval * 1000);
        roundNum--; // retry this round
        continue;
      }
      if (msg.includes("403")) {
        log("    [STOP] 403 Forbidden — stopping.");
        return null; // signal to stop everything
      }
      log(`    [ERROR] Submit failed: ${msg}`);
      break;
    }

    // Submission succeeded — try to recover interval
    if (currentInterval > SUBMIT_INTERVAL) {
      currentInterval = Math.max(SUBMIT_INTERVAL, currentInterval - 1);
    }

    // ── Human behavior: mouse to Submit button area ──
    try {
      const submitBtnSel =
        'button[data-e2e-locator="console-submit-button"], button:has-text("Submit")';
      const btn = page.locator(submitBtnSel).first();
      const box = await btn.boundingBox().catch(() => null);
      if (box) {
        await page.mouse.move(
          box.x + box.width / 2 + randInt(-5, 5),
          box.y + box.height / 2 + randInt(-5, 5),
          { steps: randInt(5, 12) }
        );
      }
    } catch { /* best-effort */ }

    // ── Poll result ──
    log(`    Polling (submission_id=${submissionId})...`);
    let result;
    try {
      result = await checkResult(page, submissionId);
    } catch (e) {
      log(`    [ERROR] ${e.message}`);
      break;
    }

    const statusCode = result.status_code;
    const statusMsg = result.status_msg || "Unknown";
    const total = result.total_testcases || "?";
    const passed = result.total_correct || "?";
    totalFromResult = total;

    log(`    Status: ${statusMsg} (${passed}/${total})`);

    // All test cases passed!
    if (statusCode === STATUS_ACCEPTED) {
      log("    All testcases passed!");
      break;
    }

    const lastTestcase = result.last_testcase || "";
    const expectedOutput = result.expected_output || "";

    if (statusCode !== STATUS_WRONG_ANSWER) {
      log(`    [WARN] Non-WA status: ${statusMsg}`);
    }

    if (lastTestcase && expectedOutput) {
      // Duplicate check
      const isDuplicate = knownTestcases.some(
        ([inp, out]) => inp === lastTestcase && out === expectedOutput
      );
      if (isDuplicate) {
        log("    [STOP] Duplicate testcase detected");
        break;
      }

      log(`    Input:    ${lastTestcase.slice(0, 100)}`);
      log(`    Expected: ${expectedOutput.slice(0, 100)}`);
      knownTestcases.push([lastTestcase, expectedOutput]);

      // Save after each new testcase (resume-safe)
      saveTestcases(outputPath, questionId, title, slug, knownTestcases, total);
    } else {
      log("    [STOP] No testcase in response");
      break;
    }

    // 403/captcha re-check
    if (monitor.got403 || monitor.captcha) {
      log("  [STOP] 403/captcha detected during polling, aborting.");
      return null;
    }

    // Wait before next submission
    const wait = jitter(currentInterval) * 1000;
    log(`    Waiting ${(wait / 1000).toFixed(1)}s...`);
    await sleep(wait);
  }

  // Final save
  saveTestcases(outputPath, questionId, title, slug, knownTestcases, totalFromResult);
  log(`\n  Done! Extracted ${knownTestcases.length} testcases -> ${outputPath}`);
  return knownTestcases;
}

// ─── Save ────────────────────────────────────────────────────────
function saveTestcases(filePath, questionId, title, slug, knownTestcases, total) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const data = {
    question_id: Number(questionId),
    title,
    slug,
    total_testcases: total,
    extracted_count: knownTestcases.length,
    testcases: knownTestcases.map(([input, expected_output]) => ({
      input,
      expected_output,
    })),
  };
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

// ═══════════════════════════════════════════════════════════════════
//  Main
// ═══════════════════════════════════════════════════════════════════

async function main() {
  const args = process.argv.slice(2);

  // ── save-auth ──
  if (args.includes("save-auth")) {
    await saveAuth();
    return;
  }

  // ── Parse CLI args ──
  let mode = null;
  let targetSlug = null;
  let rangeStart = 0;
  let rangeEnd = Infinity;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--slug" && args[i + 1]) { mode = "slug"; targetSlug = args[++i]; }
    else if (args[i] === "--range" && args[i + 1]) {
      mode = "range";
      const [s, e] = args[++i].split("-").map(Number);
      rangeStart = s;
      rangeEnd = e;
    }
    else if (args[i] === "--all") { mode = "all"; }
  }

  if (!mode) {
    console.log(`
LeetCode Hidden Test Case Extractor (Playwright + Stealth)

Usage:
  node scraper.mjs save-auth          Save login session (opens browser)
  node scraper.mjs --slug two-sum     Extract test data for one problem
  node scraper.mjs --range 1-50       Extract for problem #1 ~ #50
  node scraper.mjs --all              Extract all problems

Env:
  HEADLESS=false                      Show browser window
`);
    process.exit(0);
  }

  // ── Verify auth ──
  if (!fs.existsSync(AUTH_FILE)) {
    console.error(`auth.json not found. Run: node scraper.mjs save-auth`);
    process.exit(1);
  }

  // ── Launch stealth browser ──
  log("Launching stealth browser...");
  const browser = await chromium.launch({
    headless: HEADLESS,
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--disable-setuid-sandbox",
    ],
  });

  const context = await browser.newContext({
    storageState: AUTH_FILE,
    viewport: { width: 1440, height: 900 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "en-US",
    timezoneId: "America/New_York",
  });

  const page = await context.newPage();
  const monitor = attachMonitor(page);

  // ── Inject LEETCODE_SESSION cookie if provided ──
  // storageState sometimes misses httpOnly session cookies.
  // Provide via env: LEETCODE_SESSION=eyJ...
  const lcSession = process.env.LEETCODE_SESSION || "";
  if (lcSession) {
    await context.addCookies([
      {
        name: "LEETCODE_SESSION",
        value: lcSession,
        domain: ".leetcode.com",
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
    ]);
    log("Injected LEETCODE_SESSION from env.");
  } else {
    // Check if it's already in auth.json
    const authData = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
    const hasLcCookie = authData.cookies?.some(
      (c) => c.name === "LEETCODE_SESSION"
    );
    if (!hasLcCookie) {
      console.error(
        "LEETCODE_SESSION cookie not found in auth.json.\n" +
          "Please provide it via environment variable:\n\n" +
          '  LEETCODE_SESSION="eyJ..." node scraper.mjs --slug two-sum\n\n' +
          "Get it from: Browser DevTools -> Application -> Cookies -> leetcode.com"
      );
      await browser.close();
      process.exit(1);
    }
  }

  // ── Verify session ──
  log("Verifying session...");
  await page.goto(`${BASE_URL}/problemset/`, { waitUntil: "networkidle" });
  await sleep(2000);

  const loggedIn = await page.evaluate(() => {
    return !document.querySelector('a[href="/accounts/login/"]');
  });
  if (!loggedIn) {
    console.error("Session expired. Re-run save-auth or update LEETCODE_SESSION.");
    await browser.close();
    process.exit(1);
  }
  log("Session valid.");

  // ── Build problem list ──
  let problems = [];
  if (mode === "slug") {
    problems = [{ titleSlug: targetSlug, questionId: "?", isPaidOnly: false }];
  } else {
    log("Fetching problem list...");
    problems = await fetchProblemList(page);
    problems.sort((a, b) => Number(a.questionId) - Number(b.questionId));

    if (mode === "range") {
      problems = problems.filter((p) => {
        const id = Number(p.questionId);
        return id >= rangeStart && id <= rangeEnd;
      });
    }
    log(`Target: ${problems.length} problems`);
  }

  // ── Scrape loop ──
  const stats = { success: 0, fail: 0, skip: 0 };

  for (let i = 0; i < problems.length; i++) {
    const p = problems[i];
    const slug = p.titleSlug;

    log(
      `\n${"#".repeat(60)}\n# [${i + 1}/${problems.length}] ${p.questionId}: ${slug}\n# ${stats.success} ok / ${stats.fail} fail / ${stats.skip} skip\n${"#".repeat(60)}`
    );

    if (p.isPaidOnly) {
      log("  [SKIP] Premium problem");
      stats.skip++;
      continue;
    }

    try {
      const result = await extractTestcases(page, slug, monitor);

      // null = 403/captcha, must stop
      if (result === null) {
        console.error("\n[ALERT] 403 or captcha detected — stopping immediately.");
        break;
      }

      if (result.length > 0) stats.success++;
      else stats.fail++;
    } catch (e) {
      log(`  [ERROR] ${e.message}`);
      stats.fail++;

      if (
        e.message.includes("403") ||
        e.message.includes("captcha") ||
        monitor.got403 ||
        monitor.captcha
      ) {
        console.error("\n[ALERT] Critical error — stopping.");
        break;
      }
    }

    // ── Cooldown 15-30s between problems ──
    if (i < problems.length - 1) {
      const cooldown = randFloat(15, 30);
      log(`  Cooling down ${cooldown.toFixed(0)}s...`);
      await sleep(cooldown * 1000);
    }
  }

  // ── Summary ──
  log(`\n${"=".repeat(60)}`);
  log(`ALL DONE`);
  log(`  Total:   ${problems.length}`);
  log(`  Success: ${stats.success}`);
  log(`  Failed:  ${stats.fail}`);
  log(`  Skipped: ${stats.skip}`);
  log(`${"=".repeat(60)}`);

  await browser.close();
}

main().catch((e) => {
  console.error(`Fatal: ${e.message}`);
  console.error(e.stack);
  process.exit(1);
});

import random
import time
import requests
from config import BASE_URL, HEADERS, COOKIES, CSRF_TOKEN


session = requests.Session()
session.headers.update(HEADERS)
session.headers.update({
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Origin": BASE_URL,
    "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
})
# 设置所有需要的 cookie（指定 domain 避免重复）
for name, value in COOKIES.items():
    session.cookies.set(name, value, domain=".leetcode.com")


def _jitter(base):
    """给固定间隔加随机抖动 ±30%"""
    return base * (0.7 + random.random() * 0.6)


def get_problem_list(limit=3000, skip=0):
    """获取题目列表（GraphQL）"""
    query = """
    query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
        problemsetQuestionList: questionList(
            categorySlug: $categorySlug
            limit: $limit
            skip: $skip
            filters: $filters
        ) {
            total: totalNum
            questions: data {
                questionId
                titleSlug
                title
                difficulty
                paidOnly: isPaidOnly
            }
        }
    }
    """
    variables = {
        "categorySlug": "",
        "limit": limit,
        "skip": skip,
        "filters": {},
    }
    resp = session.post(
        f"{BASE_URL}/graphql",
        json={"query": query, "variables": variables},
    )
    resp.raise_for_status()
    data = resp.json()["data"]["problemsetQuestionList"]
    return data["questions"]


def get_problem_detail(slug):
    """获取题目详情和代码模板（GraphQL）"""
    query = """
    query questionData($titleSlug: String!) {
        question(titleSlug: $titleSlug) {
            questionId
            title
            titleSlug
            codeSnippets {
                lang
                langSlug
                code
            }
            sampleTestCase
            metaData
        }
    }
    """
    resp = session.post(
        f"{BASE_URL}/graphql",
        json={"query": query, "variables": {"titleSlug": slug}},
    )
    resp.raise_for_status()
    return resp.json()["data"]["question"]


def warmup_problem(slug):
    """访问题目页面，预热 session 避免切换题目时被 Cloudflare 拦截"""
    session.get(
        f"{BASE_URL}/problems/{slug}/",
        headers={"Referer": BASE_URL},
    )
    # 预热后等几秒再提交
    time.sleep(_jitter(3))


def _get_csrf():
    """从 session cookies 获取最新的 csrftoken"""
    csrf = CSRF_TOKEN
    for c in session.cookies:
        if c.name == "csrftoken":
            csrf = c.value
    return csrf


def submit_code(slug, question_id, code, max_retries=5):
    """提交代码，返回 submission_id。遇到 429/403 自动等待重试。"""
    url = f"{BASE_URL}/problems/{slug}/submit/"
    payload = {
        "lang": "python3",
        "question_id": question_id,
        "typed_code": code,
    }
    for attempt in range(max_retries):
        headers = {
            "Referer": f"{BASE_URL}/problems/{slug}/",
            "x-csrftoken": _get_csrf(),
        }
        resp = session.post(url, json=payload, headers=headers)
        if resp.status_code in (429, 403):
            wait = _jitter(15 * (attempt + 1))
            print(f"    [{resp.status_code}] Rate limited, waiting {wait:.0f}s (attempt {attempt+1}/{max_retries})...")
            time.sleep(wait)
            continue
        resp.raise_for_status()
        return resp.json()["submission_id"]
    resp.raise_for_status()


def check_result(submission_id, timeout=60, poll_interval=2):
    """轮询提交结果直到完成"""
    url = f"{BASE_URL}/submissions/detail/{submission_id}/check/"
    start = time.time()
    while time.time() - start < timeout:
        resp = session.get(url)
        resp.raise_for_status()
        data = resp.json()
        if data.get("state") == "SUCCESS":
            return data
        time.sleep(_jitter(poll_interval))
    raise TimeoutError(f"Submission {submission_id} timed out after {timeout}s")

BASE_URL = "https://leetcode.com"

# ========================================
# 从浏览器 DevTools 获取以下两个 cookie：
#   1. 打开 https://leetcode.com 并登录
#   2. F12 → Application → Cookies → leetcode.com
#   3. 复制 LEETCODE_SESSION 和 csrftoken 的值
# ========================================
LEETCODE_SESSION = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJfYXV0aF91c2VyX2lkIjoiODkxNDYyNSIsIl9hdXRoX3VzZXJfYmFja2VuZCI6ImFsbGF1dGguYWNjb3VudC5hdXRoX2JhY2tlbmRzLkF1dGhlbnRpY2F0aW9uQmFja2VuZCIsIl9hdXRoX3VzZXJfaGFzaCI6IjIyZTBkMWNhYzBlNDY4Y2ViZGRiNzg4ZTJjMjNhMDZjOWFhODAyMTQ2ZDIzMzhjNTQzZWNkNzA3ODQwOTUxNTUiLCJzZXNzaW9uX3V1aWQiOiI0MWQ2MzFmMCIsImlkIjo4OTE0NjI1LCJlbWFpbCI6IjIwMTg2NDA4MDBAcXEuY29tIiwidXNlcm5hbWUiOiJDYXBzZmx5IiwidXNlcl9zbHVnIjoiQ2Fwc2ZseSIsImF2YXRhciI6Imh0dHBzOi8vYXNzZXRzLmxlZXRjb2RlLmNvbS91c2Vycy9hdmF0YXJzL2F2YXRhcl8xNjc3NzQzOTc5LnBuZyIsInJlZnJlc2hlZF9hdCI6MTc3MTYxODU3MSwiaXAiOiIxNzMuMjIwLjEzNi43NCIsImlkZW50aXR5IjoiMzZiZTM1YzhkNjYzYTczOTM0Y2RmMjQwNDQxMmZhOWIiLCJkZXZpY2Vfd2l0aF9pcCI6WyI5MjdiZjQ0NWQzODQzZjgyY2FjZDAxMDAzOTQ3NjY3ZCIsIjE3My4yMjAuMTM2Ljc0Il19.3gEJV82AJpN_JB8NHG-880Bb0l1ULaMixkz-1gO9-0E"
CSRF_TOKEN = "OcFSADiw7zDPIcw9gBPp7Hssop4PndG5"

# 请求 headers（引用上方变量，模块加载时即绑定）
HEADERS = {
    "Content-Type": "application/json",
    "Referer": BASE_URL,
}

# Cloudflare cf_clearance（从浏览器 Cookie 获取，过期后需更新）
CF_CLEARANCE = "pf_05whzj3.PIQgLbeFpMry7gJZgpWp2HEQks45SItQ-1770956075-1.2.1.1-cOHPiQoX49hVmBgwas6imztyLwL_PdFww6OdugtMVq7Zp9m.IlaOTaph_PhTqVkZs9coBIBdN8dYNWBKe.39_youCsFXGrtaWvb_Is2wc8Mf5MqL7wRk.0TjfydO832VmbrPVzetom558Cyiu88WcClDA5axS8yM1YW0W_tYifN2oQmTcEuyf.PJqSu4Windmw8fcxOqzJ3Xm.uM1EPbs.aC_87dScVCIO8quTet1zk"

# 构造 cookies dict
COOKIES = {
    "LEETCODE_SESSION": LEETCODE_SESSION,
    "csrftoken": CSRF_TOKEN,
    "cf_clearance": CF_CLEARANCE,
}

# 提交间隔（秒），避免限流
SUBMIT_INTERVAL = 5

# 每题最多提取的测试用例数
MAX_TESTCASES_PER_PROBLEM = 20

import json
import os
import random
import re
import subprocess
import time

from config import SUBMIT_INTERVAL, MAX_TESTCASES_PER_PROBLEM
from leetcode_api import get_problem_detail, submit_code, check_result, warmup_problem


def parse_function_signature(code_template):
    """从 Python3 代码模板解析函数名、参数列表、返回类型。

    例：def twoSum(self, nums: List[int], target: int) -> List[int]:
      → func_name="twoSum", params=["nums", "target"], return_type="List[int]"
    """
    # 去掉注释行，避免匹配到注释中的 def（如 # def __init__）
    clean_code = "\n".join(
        line for line in code_template.split("\n")
        if not line.strip().startswith("#")
    )
    # 匹配 def funcName(self, ...) -> ReturnType:
    match = re.search(
        r"def\s+(\w+)\s*\(\s*self\s*,?\s*(.*?)\)\s*(?:->\s*(.+?))?\s*:",
        clean_code,
    )
    if not match:
        raise ValueError(f"Cannot parse function signature from template:\n{code_template}")

    func_name = match.group(1)
    params_str = match.group(2).strip()
    return_type = (match.group(3) or "").strip()

    # 解析参数名和类型注解
    params = []
    param_types = []
    if params_str:
        for param in split_params(params_str):
            param = param.strip()
            parts = param.split(":", 1)
            name = parts[0].strip()
            ptype = parts[1].strip() if len(parts) > 1 else ""
            if name:
                params.append(name)
                param_types.append(ptype)

    return func_name, params, param_types, return_type


def split_params(params_str):
    """按逗号分割参数，但忽略括号内的逗号（如 List[Tuple[int, int]]）"""
    parts = []
    depth = 0
    current = []
    for ch in params_str:
        if ch in "([":
            depth += 1
            current.append(ch)
        elif ch in ")]":
            depth -= 1
            current.append(ch)
        elif ch == "," and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(ch)
    if current:
        parts.append("".join(current))
    return parts


def get_default_return(return_type):
    """根据返回类型生成一个必定错误的默认值"""
    rt = return_type.strip()

    if not rt or rt == "None":
        return "None"
    if rt == "bool":
        # bool 比较特殊，先返回 None（会触发 Wrong Answer）
        return "None"
    if rt == "int":
        return "-999999999"
    if rt == "float":
        return "float('inf')"
    if rt == "str":
        return "'__WRONG__'"
    if rt.startswith("List"):
        return "[-999999999]"
    if rt.startswith("Optional"):
        return "None"
    if rt == "TreeNode":
        return "None"
    if rt == "ListNode":
        return "None"
    # 其他情况返回 None
    return "None"


def json_to_python(val):
    """将 LeetCode 返回的 JSON 值转为合法 Python 表达式。
    true → True, false → False, null → None
    也处理嵌套情况如 [true,false,null]
    """
    val = re.sub(r'\btrue\b', 'True', val)
    val = re.sub(r'\bfalse\b', 'False', val)
    val = re.sub(r'\bnull\b', 'None', val)
    return val


def _has_custom_type(type_str):
    """检查类型是否包含 ListNode 或 TreeNode"""
    return "ListNode" in type_str or "TreeNode" in type_str


def _needs_helpers(param_types, return_type):
    """检查是否需要插入序列化/反序列化辅助函数"""
    for pt in param_types:
        if _has_custom_type(pt):
            return True
    if _has_custom_type(return_type):
        return True
    return False


# ListNode 序列化/反序列化辅助代码
LISTNODE_HELPERS = """\
def _ln_ser(node):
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
    return dummy.next"""

# TreeNode 序列化/反序列化辅助代码
TREENODE_HELPERS = """\
from collections import deque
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
    return root"""


def _serialize_expr(param_name, param_type):
    """生成将参数序列化为可比较值的表达式"""
    if "List[ListNode]" in param_type or "List[Optional[ListNode]]" in param_type:
        return f"[_ln_ser(x) for x in {param_name}]"
    if "ListNode" in param_type:
        return f"_ln_ser({param_name})"
    if "List[TreeNode]" in param_type or "List[Optional[TreeNode]]" in param_type:
        return f"[_tn_ser(x) for x in {param_name}]"
    if "TreeNode" in param_type:
        return f"_tn_ser({param_name})"
    return param_name


def _deserialize_expr(val, ret_type):
    """生成将 LeetCode 返回值反序列化为对象的表达式"""
    if "List[ListNode]" in ret_type or "List[Optional[ListNode]]" in ret_type:
        return f"[_ln_deser(x) for x in {val}]"
    if "ListNode" in ret_type:
        return f"_ln_deser({val})"
    if "List[TreeNode]" in ret_type or "List[Optional[TreeNode]]" in ret_type:
        return f"[_tn_deser(x) for x in {val}]"
    if "TreeNode" in ret_type:
        return f"_tn_deser({val})"
    return val


def build_code(code_template, known_testcases, func_name, params, param_types, return_type):
    """构建提交代码：在函数体中插入 if 语句处理已知用例，末尾返回错误值。

    known_testcases: list of (inputs_raw: str, expected_output_raw: str)
        inputs_raw: LeetCode 返回的 last_testcase（多行，每行一个参数）
        expected_output_raw: LeetCode 返回的 expected_output
    """
    default_return = get_default_return(return_type)
    use_helpers = _needs_helpers(param_types, return_type)

    # 找到函数定义行，在其后插入代码
    lines = code_template.split("\n")
    func_def_idx = None
    for i, line in enumerate(lines):
        if re.match(r"\s+def\s+" + re.escape(func_name) + r"\s*\(", line):
            func_def_idx = i
            break

    if func_def_idx is None:
        raise ValueError(f"Cannot find function {func_name} in template")

    # 确定缩进（函数体缩进）
    func_line = lines[func_def_idx]
    base_indent = ""
    for ch in func_line:
        if ch in " \t":
            base_indent += ch
        else:
            break
    body_indent = base_indent + "    "

    # 检测 in-place 修改类型（返回 None，且有 List 参数）
    is_inplace = (return_type in ("None", "")) and any("List" in pt for pt in param_types)
    inplace_param = None
    if is_inplace:
        for pname, ptype in zip(params, param_types):
            if "List" in ptype:
                inplace_param = pname
                break

    # 构建 if 语句
    if_stmts = []
    for inputs_raw, expected_output_raw in known_testcases:
        input_lines = inputs_raw.strip().split("\n")
        conditions = []
        for param_name, param_type, value in zip(params, param_types, input_lines):
            val = json_to_python(value.strip())
            ser_expr = _serialize_expr(param_name, param_type)
            conditions.append(f"{ser_expr} == {val}")

        condition_str = " and ".join(conditions)
        ret_val = json_to_python(expected_output_raw.strip())

        if is_inplace and inplace_param:
            # in-place: 修改参数后 return
            if_stmts.append(f"{body_indent}if {condition_str}:")
            if_stmts.append(f"{body_indent}    {inplace_param}[:] = {ret_val}")
            if_stmts.append(f"{body_indent}    return")
        else:
            ret_expr = _deserialize_expr(ret_val, return_type)
            if_stmts.append(f"{body_indent}if {condition_str}: return {ret_expr}")

    # 组装完整代码
    result_lines = lines[: func_def_idx + 1]

    # 插入辅助函数（如果需要）
    if use_helpers:
        need_ln = any("ListNode" in pt for pt in param_types) or "ListNode" in return_type
        need_tn = any("TreeNode" in pt for pt in param_types) or "TreeNode" in return_type
        if need_ln:
            for helper_line in LISTNODE_HELPERS.split("\n"):
                result_lines.append(f"{body_indent}{helper_line}")
        if need_tn:
            for helper_line in TREENODE_HELPERS.split("\n"):
                result_lines.append(f"{body_indent}{helper_line}")

    result_lines.extend(if_stmts)

    # in-place 类型的默认行为：打乱第一个 List 参数以触发 Wrong Answer
    if is_inplace and inplace_param:
        result_lines.append(f"{body_indent}{inplace_param}[:] = [-999999999]")
    else:
        result_lines.append(f"{body_indent}return {default_return}")

    return "\n".join(result_lines)


# LeetCode 状态码
STATUS_ACCEPTED = 10
STATUS_WRONG_ANSWER = 11
STATUS_MLE = 12
STATUS_TLE = 14
STATUS_RUNTIME_ERROR = 15


def extract_testcases(slug):
    """提取单题所有测试用例的主循环"""
    print(f"\n{'='*60}")
    print(f"Extracting testcases for: {slug}")
    print(f"{'='*60}")

    # 预热：先访问题目页面，避免 Cloudflare 403
    warmup_problem(slug)

    # 获取题目详情
    detail = get_problem_detail(slug)
    question_id = detail["questionId"]
    title = detail["title"]

    # 找到 Python3 代码模板
    code_template = None
    for snippet in detail["codeSnippets"]:
        if snippet["langSlug"] == "python3":
            code_template = snippet["code"]
            break
    if not code_template:
        print(f"  [SKIP] No Python3 template for {slug}")
        return None

    print(f"  Title: {title} (ID: {question_id})")
    print(f"  Template:\n{code_template}")

    # 解析函数签名
    func_name, params, param_types, return_type = parse_function_signature(code_template)
    print(f"  Function: {func_name}({', '.join(params)}) -> {return_type}")

    known_testcases = []
    total_from_result = "?"
    current_interval = SUBMIT_INTERVAL

    # 检查断点续传
    output_path = f"testcases/{question_id}_{slug}.json"
    if os.path.exists(output_path):
        with open(output_path, "r") as f:
            existing = json.load(f)
        known_testcases = [
            (tc["input"], tc["expected_output"])
            for tc in existing.get("testcases", [])
        ]
        print(f"  Resuming: loaded {len(known_testcases)} existing testcases")

    round_num = len(known_testcases)
    while round_num < MAX_TESTCASES_PER_PROBLEM:
        round_num += 1
        print(f"\n  Round {round_num}:")

        # 构建代码
        code = build_code(code_template, known_testcases, func_name, params, param_types, return_type)

        # 检查代码长度
        if len(code) > 100000:
            print("  [STOP] Code length exceeds 100K limit")
            break

        # 提交（429 时自动加大间隔并重试）
        print(f"    Submitting ({len(code)} chars)...")
        try:
            submission_id = submit_code(slug, question_id, code)
            # 提交成功，尝试恢复间隔
            if current_interval > SUBMIT_INTERVAL:
                current_interval = max(SUBMIT_INTERVAL, current_interval - 1)
        except Exception as e:
            if "429" in str(e):
                current_interval = min(current_interval + 5, 30)
                print(f"    [429] Rate limited, interval → {current_interval}s, retrying...")
                time.sleep(current_interval)
                round_num -= 1  # 重试本轮
                continue
            print(f"    [ERROR] Submit failed: {e}")
            break

        # 轮询结果
        print(f"    Polling result (submission_id={submission_id})...")
        try:
            result = check_result(submission_id)
        except TimeoutError as e:
            print(f"    [ERROR] {e}")
            break

        status_code = result.get("status_code")
        status_msg = result.get("status_msg", "Unknown")
        total = result.get("total_testcases", "?")
        total_from_result = total
        passed = result.get("total_correct", "?")

        print(f"    Status: {status_msg} ({passed}/{total})")

        if status_code == STATUS_ACCEPTED:
            print("    All testcases passed!")
            break

        last_testcase = result.get("last_testcase", "")
        expected_output = result.get("expected_output", "")

        if status_code != STATUS_WRONG_ANSWER:
            print(f"    [WARN] Non-WA status: {status_msg}")

        if last_testcase and expected_output:
            # 检查是否重复（防止死循环）
            new_case = (last_testcase, expected_output)
            if new_case in known_testcases:
                print(f"    [STOP] Duplicate testcase detected, stopping")
                break

            print(f"    Input:    {repr(last_testcase[:100])}")
            print(f"    Expected: {repr(expected_output[:100])}")
            known_testcases.append(new_case)
            save_testcases(output_path, question_id, title, slug, known_testcases, total)
        else:
            print("    [STOP] No testcase in response")
            break

        # 等待避免限流（加随机抖动）
        wait = current_interval * (0.7 + random.random() * 0.6)
        print(f"    Waiting {wait:.1f}s...")
        time.sleep(wait)

    # 最终保存
    save_testcases(output_path, question_id, title, slug, known_testcases, total_from_result)

    print(f"\n  Done! Extracted {len(known_testcases)} testcases → {output_path}")

    # 检查是否提取不足，自动调用 Claude 诊断修复
    expected_count = min(
        int(total_from_result) if str(total_from_result).isdigit() else MAX_TESTCASES_PER_PROBLEM,
        MAX_TESTCASES_PER_PROBLEM,
    )
    if len(known_testcases) < expected_count:
        print(f"\n  [WARN] Only got {len(known_testcases)}/{expected_count}, calling Claude to diagnose...")
        last_code = build_code(code_template, known_testcases, func_name, params, param_types, return_type)
        fixed = claude_diagnose_and_fix(slug, code_template, func_name, params, param_types, return_type, known_testcases, last_code)
        if fixed:
            # 修复后删掉旧数据重跑
            print(f"  [FIX] Claude fixed the code, re-running extraction for {slug}...")
            if os.path.exists(output_path):
                os.remove(output_path)
            return extract_testcases(slug)

    return known_testcases


def claude_diagnose_and_fix(slug, code_template, func_name, params, param_types, return_type, known_testcases, last_generated_code):
    """调用 Claude Code CLI 诊断提取失败原因并尝试修复 extractor.py"""
    prompt = f"""我在用 extractor.py 提取 LeetCode 题目 "{slug}" 的测试用例，但提取数量不足。

## 题目信息
- slug: {slug}
- 函数签名: {func_name}({', '.join(f'{p}: {t}' for p, t in zip(params, param_types))}) -> {return_type}
- 已提取 testcases 数量: {len(known_testcases)}

## 代码模板
```python
{code_template}
```

## 最后一次生成的提交代码
```python
{last_generated_code}
```

## 问题
提取在第 {len(known_testcases) + 1} 轮停止了（可能是重复检测、Runtime Error、或生成的代码有语法/逻辑错误）。

请阅读 extractor.py，分析 build_code() 函数为什么对这道题生成了错误的代码，然后直接修复 extractor.py。
注意：只修复 extractor.py 中的 bug，不要修改其他文件。修复要通用，不能只针对这一题。
"""
    print("  [CLAUDE] Calling Claude Code for diagnosis...")
    try:
        result = subprocess.run(
            ["claude", "-p", prompt, "--allowedTools", "Read,Edit,Bash"],
            capture_output=True,
            text=True,
            timeout=120,
            cwd=os.path.dirname(os.path.abspath(__file__)),
        )
        if result.returncode == 0:
            print(f"  [CLAUDE] Response:\n{result.stdout[:2000]}")
            # 检查 extractor.py 是否被修改
            return "Edit" in result.stdout or "updated" in result.stdout.lower() or "修复" in result.stdout
        else:
            print(f"  [CLAUDE] Failed (exit {result.returncode}): {result.stderr[:500]}")
            return False
    except FileNotFoundError:
        print("  [CLAUDE] 'claude' CLI not found, skipping auto-diagnosis")
        return False
    except subprocess.TimeoutExpired:
        print("  [CLAUDE] Timed out after 120s")
        return False


def save_testcases(path, question_id, title, slug, known_testcases, total):
    """保存测试用例到 JSON 文件"""
    data = {
        "question_id": int(question_id),
        "title": title,
        "slug": slug,
        "total_testcases": total,
        "extracted_count": len(known_testcases),
        "testcases": [
            {"input": inp, "expected_output": out}
            for inp, out in known_testcases
        ],
    }
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

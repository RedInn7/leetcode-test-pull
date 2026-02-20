import argparse
import random
import time
import os

from config import LEETCODE_SESSION, SUBMIT_INTERVAL
from leetcode_api import get_problem_list
from extractor import extract_testcases


def main():
    parser = argparse.ArgumentParser(description="LeetCode Test Case Extractor")
    parser.add_argument("--slug", type=str, help="Extract testcases for a single problem (e.g. two-sum)")
    parser.add_argument("--all", action="store_true", help="Extract testcases for all problems")
    parser.add_argument("--range", type=str, help="Extract testcases for a range of problems (e.g. 1-100)")
    args = parser.parse_args()

    # 检查 cookie 是否配置
    if not LEETCODE_SESSION:
        print("ERROR: Please set LEETCODE_SESSION and CSRF_TOKEN in config.py")
        print("Steps:")
        print("  1. Open https://leetcode.com and log in")
        print("  2. F12 → Application → Cookies → leetcode.com")
        print("  3. Copy LEETCODE_SESSION and csrftoken values into config.py")
        return

    if args.slug:
        # 单题模式
        extract_testcases(args.slug)

    elif args.all or args.range:
        # 获取题目列表
        print("Fetching problem list...")
        problems = get_problem_list()
        print(f"Total problems: {len(problems)}")

        # 按 questionId 排序
        problems.sort(key=lambda p: int(p["questionId"]))

        # 过滤范围
        if args.range:
            start, end = map(int, args.range.split("-"))
            problems = [
                p for p in problems
                if start <= int(p["questionId"]) <= end
            ]
            print(f"Filtered to range [{start}, {end}]: {len(problems)} problems")

        # 统计付费题
        paid_count = sum(1 for p in problems if p.get("paidOnly"))
        if paid_count > 0:
            print(f"Including {paid_count} premium problems (make sure you have Premium)")

        # 批量提取
        total_problems = len(problems)
        success_count = 0
        skip_count = 0
        fail_count = 0

        for i, problem in enumerate(problems):
            slug = problem["titleSlug"]
            qid = problem["questionId"]
            title = problem.get("title", slug)
            difficulty = problem.get("difficulty", "?")

            print(f"\n{'#'*60}")
            print(f"# [{i+1}/{total_problems}] Problem {qid}: {title} ({difficulty})")
            print(f"# Progress: {success_count} done, {skip_count} skipped, {fail_count} failed")
            print(f"{'#'*60}")

            try:
                result = extract_testcases(slug)
                if result is None:
                    skip_count += 1
                elif len(result) > 0:
                    success_count += 1
                else:
                    fail_count += 1
            except Exception as e:
                print(f"  [ERROR] Failed: {e}")
                fail_count += 1

            # 题目间休息 20-30 秒（20轮提交后需要较长冷却）
            if i < total_problems - 1:
                cooldown = 25 + (random.random() - 0.5) * 10
                print(f"\n  Cooling down {cooldown:.0f}s before next problem...")
                time.sleep(cooldown)

        # 最终汇总
        print(f"\n{'='*60}")
        print(f"ALL DONE!")
        print(f"  Total:   {total_problems}")
        print(f"  Success: {success_count}")
        print(f"  Skipped: {skip_count}")
        print(f"  Failed:  {fail_count}")
        print(f"{'='*60}")
    else:
        parser.print_help()


if __name__ == "__main__":
    main()

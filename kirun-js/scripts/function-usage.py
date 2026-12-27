#!/usr/bin/env python3
"""Count which KIRun functions the app definitions call.

The lazy split in src/engine/function/system (the date functions and
rare/RarelyUsedFunctions.ts) follows these counts. Run it again when the apps
have changed enough to move a function between the first load and a lazy file:

    python3 scripts/function-usage.py <folder of app definitions> [namespace prefix]

    python3 scripts/function-usage.py ../../modlix-apps System

It walks every JSON file under the folder and finds KIRun statements (objects
with statementName, namespace and name). A statement under a page's
`eventFunctions` runs in the browser and counts as "page"; anything else (server
functions, events) counts as "other" and does not run in kirun-js. Each statement
counts once per (app, definition, function, statement), so the many backup
copies of one page do not inflate the numbers.
"""
import json
import os
import re
import sys
from collections import defaultdict

TIMESTAMP = re.compile(r"[-_.]?\d{8}[-_]\d{6}")

statements = defaultdict(set)  # (side, function) -> statement identities
definitions = defaultdict(set)  # (side, function) -> (app, definition)
apps = defaultdict(set)  # (side, function) -> app


def walk(node, app, definition, side, function_key):
    if isinstance(node, dict):
        namespace, name = node.get("namespace"), node.get("name")
        if (
            isinstance(namespace, str)
            and isinstance(name, str)
            and isinstance(node.get("statementName"), str)
        ):
            key = (side, f"{namespace}.{name}")
            statements[key].add((app, definition, function_key, node["statementName"]))
            definitions[key].add((app, definition))
            apps[key].add(app)
        for k, v in node.items():
            if k == "eventFunctions" and isinstance(v, dict):
                for fk, fv in v.items():
                    walk(fv, app, definition, "page", fk)
            else:
                walk(v, app, definition, side, function_key)
    elif isinstance(node, list):
        for v in node:
            walk(v, app, definition, side, function_key)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    root = sys.argv[1]
    prefix = sys.argv[2] if len(sys.argv) > 2 else ""

    files = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in (".git", "node_modules")]
        for filename in filenames:
            if not filename.endswith(".json"):
                continue
            path = os.path.join(dirpath, filename)
            try:
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except (OSError, ValueError):
                continue
            files += 1
            app = os.path.relpath(path, root).split(os.sep)[0]
            definition = TIMESTAMP.sub("", os.path.splitext(filename)[0])
            if isinstance(data, dict) and isinstance(data.get("name"), str):
                definition = data["name"]
            walk(data, app, definition, "other", "")

    pages = defaultdict(set)
    for (side, function), where in definitions.items():
        if side == "page":
            for d in where:
                pages[d].add(function)

    functions = sorted({f for _, f in statements if f.startswith(prefix)})
    rows = []
    for function in functions:
        page, other = ("page", function), ("other", function)
        rows.append(
            (
                len(definitions[page]),
                len(apps[page]),
                len(statements[page]),
                len(statements[other]),
                function,
            )
        )
    rows.sort(reverse=True)

    print(f"{files} JSON files, {len(pages)} pages with event functions")
    print(f"{'pages':>6} {'apps':>5} {'page calls':>11} {'other calls':>12}  function")
    for page_count, app_count, page_calls, other_calls, function in rows:
        print(f"{page_count:>6} {app_count:>5} {page_calls:>11} {other_calls:>12}  {function}")


if __name__ == "__main__":
    main()

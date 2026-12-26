#!/usr/bin/env python3
"""Build bounded SEO artifacts; never scan the content catalog during a request."""
import json
import sys
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def write(path, value):
    serialized = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    if "--check" in sys.argv:
        if (ROOT / path).read_text(encoding="utf-8") != serialized:
            raise SystemExit("Outdated SEO artifact: " + path)
    else:
        (ROOT / path).write_text(serialized, encoding="utf-8", newline="\n")


def pack(number):
    # Three base-36 characters per slot, zero means no verified replacement.
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    return "".join(alphabet[number // base % 36] for base in (1296, 36, 1))


def approved(asset):
    return (asset["publish_status"] == "published" and asset["qaStatus"] == "approved"
            and asset["authorization"]["status"] == "authorized")


def main():
    catalog = read("src/lib/content/public-catalog-index.json")
    # This release has already passed authorization, publication and QA filters
    # in build-public-catalog-index.py. Expand only when explicitly approved.
    paths = sorted({
        "/word/" + row[0] for row in catalog["words"]
        if row[3] in {"1", "2", "3"} and all(row[i].strip() for i in (0, 4, 6, 7))
    })
    write("src/lib/content/seo-word-sitemap.json", {
        "releaseId": catalog["releaseId"], "levelBands": ["1", "2", "3"], "paths": paths,
    })

    archive = {asset["id"]: asset for asset in read("src/lib/content/catalog.json")["contentAssets"]}
    current, legacy = defaultdict(list), defaultdict(list)
    bounds = [300, 500, 1000, 2000, 3600, 5400, 11000]
    for row in catalog["words"]:
        n = int(row[0].split(".")[3])
        band = next(i for i, limit in enumerate(bounds, 1) if n <= limit)
        assert n > 0 and row[0] == f"hsk2025.word.l{band}.{n:0{5 if band == 7 else 4}d}.v1", row[0]
        assert approved(archive[row[0]])
        current[row[4], row[6], row[7]].append(n)
    slots = [[] for _ in range(8)]
    for asset_id, asset in archive.items():
        match = re.fullmatch(r"hsk3\.word\.l([1-7])\.(\d{4})\.v1", asset_id)
        if not match or not approved(asset):
            continue
        band, slot = map(int, match.groups())
        assert slot > 0
        slots[band].extend([0] * (slot - len(slots[band])))
        key = tuple(asset["payload"].get(k, "") for k in ("hanzi", "pinyin", "meaning"))
        if all(key):
            legacy[key].append((band, slot))
    for key, sources in legacy.items():
        if len(sources) == len(current[key]) == 1:
            band, slot = sources[0]
            slots[band][slot - 1] = current[key][0]

    # Reviewed equivalent senses with abridged English glosses. Fail closed on drift.
    reviewed = [
        (1, 376, 1768, "网友", "online friend; netizen; Internet user", "online friend; internet user"),
        (4, 788, 3230, "下载", "to download; also pr. [xia4zai4]", "to download"),
        (3, 928, 3521, "中华民族", "the Chinese nation; the Chinese people (collective reference to all the ethnic groups in China)", "the Chinese nation"),
    ]
    for band, slot, target, hanzi, old, new in reviewed:
        tone = archive[f"hsk3.word.l{band}.{slot:04d}.v1"]["payload"]["pinyin"]
        assert legacy[hanzi, tone, old] == [(band, slot)] and current[hanzi, tone, new] == [target], hanzi
        assert slots[band][slot - 1] == 0
        slots[band][slot - 1] = target
    targets = [n for group in slots for n in group if n]
    assert len(targets) == len(set(targets))
    assert len(paths) == 1000 and len(catalog["words"]) == bounds[-1]
    assert sum(map(len, legacy.values())) == 11092
    write("src/lib/content/legacy-word-redirects.json", ["".join(map(pack, group)) for group in slots])
    print(json.dumps({"sitemapWords": len(paths), "replacements": len(targets),
                      "legacyEntries": sum(map(len, legacy.values()))}))


if __name__ == "__main__":
    main()

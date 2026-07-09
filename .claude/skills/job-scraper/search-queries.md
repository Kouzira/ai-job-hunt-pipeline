# Search Queries for Job Scraper — Vietnam (AI/CV Engineer profile)

<!-- Customized for: fresh CS graduate (UIT–VNU-HCM, Computer Vision & Deep Learning),
     ~1 yr experience (AI Engineer/BA-AI Automation + embedded QA internship),
     based in Ho Chi Minh City. Adjust freely. -->

## Search Sites

Primary (CLI skills — `/scrape` auto-discovers every `.agents/skills/*/SKILL.md`):
- **itviec.com** — `itviec-search` CLI. IT-only board, best AI/ML coverage in VN. Salary hidden.
- **vietnamworks.com** — `vietnamworks-search` CLI. Large general board, public salary ranges.
- **topdev.vn** — `topdev-search` CLI. IT-specialist board, salary often public.
- **linkedin.com/jobs** — `linkedin-search` CLI with `-l "Ho Chi Minh City, Vietnam"` (or `-l "Vietnam"` / `--remote remote`).

Secondary (WebSearch fallback — no CLI):
- **topcv.vn** — largest general board, Cloudflare-protected → WebSearch queries only
- **careerviet.vn**, **glints.com** (Vietnam section), **jobsgo.vn**
- Company career pages worth spot-checking: VNG, MoMo, Zalo AI, Chợ Tốt, Tiki,
  FPT Software AI Center / FPT Smart Cloud, Viettel AI, KMS Technology,
  NAB Innovation Centre Vietnam, Trusting Social, Palexy, EM&AI, Katalon, Parcel Perform

## Query Categories

### Priority 1: AI Engineer (LLM / RAG / Agents) — core target

```
itviec:        -q "ai engineer" -l hcm
vietnamworks:  -q "ai engineer" -l hcm
topdev:        -q "ai engineer" -l "ho chi minh"
linkedin:      -q "AI engineer" -l "Ho Chi Minh City, Vietnam"
extra terms:   "llm engineer", "generative ai", "ai agent", "rag"
WebSearch:     topcv.vn AI engineer Hồ Chí Minh
WebSearch:     "kỹ sư AI" tuyển dụng TP.HCM
```

### Priority 2: Computer Vision / Deep Learning — degree specialization

```
itviec:        -q "computer vision" -l hcm      |  -q "deep learning"
vietnamworks:  -q "computer vision"             |  -q "image processing"
topdev:        -q "computer vision"
linkedin:      -q "computer vision engineer" -l "Vietnam"
extra terms:   "OCR", "xử lý ảnh", "thị giác máy tính"
```

### Priority 3: ML / Data adjacent (fresher–junior friendly)

```
itviec:        -q "machine learning" -l hcm     |  -q "data scientist"
vietnamworks:  -q "machine learning engineer"
linkedin:      -q "MLOps" -l "Ho Chi Minh City, Vietnam"
extra terms:   "AI fresher", "data engineer python"
```

### Priority 4: AI Automation / integration roles (OBranding-style leverage)

```
itviec:        -q "automation" -l hcm           |  -q "chatbot"
vietnamworks:  -q "AI automation"
linkedin:      -q "automation engineer python" -l "Vietnam"
extra terms:   "n8n", "prompt engineer", "business analyst AI"
```

## Location Filter

- **Primary:** Ho Chi Minh City (At office / Hybrid).
- **Accept:** Remote anywhere in Vietnam; Hybrid HCMC.
- **Skip:** onsite-only Ha Noi / Da Nang unless the role is exceptional.

## Seniority Filter

- **Target:** Fresher / Junior / Middle, or "1–2 years experience".
- **Include** Senior postings only when they say "fresher accepted", "willing to train",
  or the requirement list is actually junior-level despite the title (common on ITviec).

## Recency

Default `--jobage 14`. Vietnamese postings often carry no deadline — treat
recency as the freshness signal and let `/scrape`'s dedup handle re-posts.

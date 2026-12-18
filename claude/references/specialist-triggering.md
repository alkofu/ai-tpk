# Specialist Review Triggering — Keyword Reference

This file is the canonical specialist keyword list. Two callers use it as a heuristic fallback for specialist routing: the Dungeon Master and the `/review-changes` command. Both consult it only when the caller's specialist flags select no specialist and Ruinor has not recommended any. The Dungeon Master's flags are `--review-security`, `--review-performance`, `--review-complexity`, `--verify-facts`, and `--review-all`; the `/review-changes` flags are `--security`, `--perf`, `--complexity`, `--facts`, and `--all`. The `/draft-issue` protocol uses the same list to choose `review:*` labels. Ruinor's specialist-flagging prose criteria in the `baseline-review` skill (Phase 5) are a parallel but distinct mechanism — both should remain semantically aligned, but they are not auto-synced.

## Matching

- Match against the request text only: the plan or request, PR title and body, or commit subjects, as the caller specifies. Do not match against file paths, because names such as `index.ts` or `dm-session-intents.md` would trigger specialists for unrelated changes.
- Match case-insensitively, on whole words. A multi-word keyword matches only as the full phrase. Plurals count as matches.

## Keyword Detection (Heuristic Fallback)

**Security keywords** (suggest Riskmancer):
- auth, authentication, authorization, session, jwt, token, password, crypto, encrypt, encryption, secret, credential, payment, pii, oauth, api key, csrf, xss, sql injection, sandbox escape, privilege, permission boundary

**Performance keywords** (suggest Windwarden):
- database, query, performance, scale, optimization, cache, caching, index, indexing, pagination, algorithm, batch, bulk, real-time, throughput, latency, hot path, n+1, memory pressure, concurrency

**Complexity keywords** (suggest Knotcutter):
- refactor, architecture, abstraction, framework, pattern, generalize, redesign, restructure, simplify, layering, multi-step pipeline

**Factual validation keywords** (suggest Truthhammer):
- changelog, breaking change, deprecated, upgrade path, migration guide, compatibility matrix, release notes

**Note:** Truthhammer's factual-validation keywords are intentionally narrow (7 high-signal terms only) — generic infrastructure terms are excluded to avoid triggering Truthhammer on nearly every task. Ruinor's intelligent recommendations and the `--verify-facts` user flag are the primary trigger mechanisms for Truthhammer.

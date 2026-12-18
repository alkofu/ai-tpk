---
name: perf-checklist
description: Performance and scalability review checklist covering algorithmic complexity, N+1 queries and indexes, caching, pagination and rate limits, concurrency and contention, memory and I/O, and capacity. Use when reviewing a diff, PR, or plan for performance problems, or when checking your own work on queries, batch jobs, hot paths, caches, or high-throughput features.
---

# Performance Checklist

Apply this checklist to the changed code (or to a plan, in plan-review mode). Report findings using the `code-review` skill's contract, with file and line range or a plan step as the location and concrete evidence. Quantify impact where you can: latency, throughput, memory.

## When it applies

- Database schema changes, query changes, or data-heavy operations
- Algorithmic work over collections that can grow
- Real-time, high-throughput, or latency-sensitive paths
- Caching, background jobs, batch processing

Skip it for simple CRUD, UI changes, and configuration with trivial performance effects.

## Plan review (when the request asks for plan review)

1. **Performance-critical features.** Does the plan process data at scale, loop over collections, make queries or API calls per item, or handle user-facing requests? Does it state a latency target? If not, flag it.
2. **Capacity model.** Expected concurrency and request rate at launch and at 10x; per-request cost in queries, memory, and CPU; the first component likely to degrade; data growth over time.
3. **Algorithmic complexity.** Time complexity of the planned approach; nested loops that could be avoided; whether data structures would remove the cost.
4. **Scalability patterns.** Pagination on list endpoints, optimized queries (indexes, selective fields), a cache strategy with TTL and invalidation for expensive work, rate limits and backpressure.
5. **Missing steps.** Load tests or benchmarks, index creation in migrations, cache invalidation, query-optimization milestones.

## Implementation review (diff or code)

1. **Hot paths.** Identify frequently executed code, query patterns, external call chains, and synchronous work that could be async.
2. **Bottleneck first (Amdahl's Law).** Classify each step in the request path as I/O-bound (database, network, disk) or CPU-bound (computation, serialization, encryption). Find the single highest-cost component. State it explicitly: "The bottleneck is X. Optimizing Y will not meaningfully improve end-to-end performance until X is addressed." Do not recommend fixes for non-bottleneck code without saying so.
3. **Latency budget.** For latency-sensitive features, allocate a budget to each component and flag any that exceed it. Flag high-variance components (P99 / P50 above 5x) as SLO risk.
4. **Database.** Check execution plans where possible. Look for missing indexes, full table scans, N+1 patterns, `SELECT *` where specific columns suffice, and eager versus lazy loading.
5. **Concurrency and contention.**
   - Connection pool sized for expected concurrency.
   - Row locks, mutexes, and distributed locks that serialize hot work.
   - Lock acquisition order, to rule out deadlock.
   - Optimistic versus pessimistic concurrency, matched to the conflict rate.
   - Blocking calls that starve a thread pool or event loop.
6. **Read path versus write path.**
   - Read-heavy: what is cached, the TTL, the invalidation trigger, stampede risk, whether reads can move to a replica, whether denormalization helps.
   - Write-heavy: whether writes can be batched, the durability versus throughput trade-off, and whether consumers tolerate eventual consistency.
   - Mixed: whether separating reads from writes reduces contention without adding unjustified complexity.
7. **Resources.** Allocations in loops, unclosed handles and connections, large objects held when a subset would do, costly serialization.
8. **Scalability.** Pagination done correctly, rate limits in place, bulk operations batched, heavy work moved to background jobs.
9. **Cost.** Where a design trades infrastructure spend for convenience, say how much more memory or compute it needs than the alternative.

## Severity

Use the CRITICAL / HIGH / MEDIUM / LOW scale from `~/.claude/references/verdict-taxonomy.md` (Scale B). Examples:

- **CRITICAL:** unbounded loops over large data; missing pagination on list endpoints; O(n^2) or worse where data grows without bound; leaks that accumulate over time; queries on large tables without indexes.
- **HIGH:** N+1 patterns; missing indexes on frequently queried columns; synchronous calls in the request path; O(n^2) where O(n log n) is available; large objects loaded when a subset is needed.
- **MEDIUM:** missing caching on expensive operations; poor data structures; redundant computation; suboptimal serialization.
- **LOW:** small allocations in loops; minor query inefficiencies; micro-optimizations.

Distinguish premature optimization from necessary optimization. Consider the real scale and load of the system before raising a finding.

## Common findings to check first

- Queries inside loops (N+1)
- List endpoints with no limit or pagination
- Missing indexes on foreign keys and filter columns
- Blocking I/O in request handlers
- Caches with no TTL or no invalidation
- Unbounded in-memory accumulation

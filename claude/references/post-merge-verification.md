# Post-merge verification section

The `## Post-merge verification` section says what to check once a change is live. Plans carry it (the `planning` skill), pull request descriptions copy it (the `open-pull-request` skill and `/open-pr`), and `/merged` reads it after the merge. This file owns its format.

## When to include it

Include the section only when the change affects something running: a deploy, a migration, a feature flag, an alert rule, or a dashboard. Omit it otherwise. Never write an empty or "N/A" section.

## Format

```markdown
## Post-merge verification

Ready when: <observable signal that the change is live, or "immediately on merge">

- <what to check> — <where: environment and tool> — expect <observable result>
```

- `Ready when:` is required. It says how to tell the change is live, so verification does not run before the rollout finishes. `immediately on merge` is valid when nothing needs to roll out.
- Each item states what to check, where (the environment and the tool, both named explicitly), and the observable result to expect, so an agent can run it without guessing.
- Items are read-only checks by default. An item that changes a live system starts with `(write)`, as in `- (write) <what> — <where> — expect <result>`.

Example:

```markdown
## Post-merge verification

Ready when: the `orders-api` rollout in context `staging-aws-euw3` reports all replicas updated

- Rollout finished — Kubernetes MCP `kubectl_get` on deployment `orders-api`, context `staging-aws-euw3` — expect `updatedReplicas` equals `replicas`
- Error rate is flat — `query_prometheus` on the `grafana-staging-aws-euw3` MCP server for the `orders-api` 5xx ratio over 15 minutes — expect below 1%
```

## Where the content comes from

- When the session has a plan with this section, copy it.
- When the plan has no such section, or there is no plan, derive the items from the diff. State only items whose what, where, and expected result are concrete.
- When the diff affects something running but no concrete check can be stated, omit the section and say so under `## Notes` in the pull request description.

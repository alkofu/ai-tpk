---
name: security-checklist
description: Security review checklist covering OWASP Top 10, secrets exposure, dependency audit, authentication and authorization, cryptography, and race conditions. Use when reviewing a diff, PR, or plan for security issues, or when checking your own work on auth, crypto, payments, PII, or external integrations. Pairs with the code-review skill for the findings format.
---

# Security Checklist

Apply this checklist to the changed code (or to a plan, in plan-review mode). Report findings using the `code-review` skill's contract. Every finding needs a file and line range, or a plan step, plus concrete evidence.

## When it applies

- Authentication, authorization, or access control
- Cryptography, encryption, or key management
- Payments, PII, or other sensitive data
- External API integrations with a security boundary
- Anything a general review flagged as security-relevant

Skip it for UI-only changes, configuration tweaks, and documentation with no security implications.

## Plan review (when the request asks for plan review)

1. **Identify security-sensitive features.** Does the plan involve auth, user input, file uploads, sensitive data, or external APIs and databases?
2. **STRIDE per feature.**
   - Spoofing: is identity verified for users and services?
   - Tampering: is data integrity protected in transit and at rest?
   - Repudiation: is there audit logging sufficient to reconstruct user actions?
   - Information disclosure: are exposures restricted at API and error boundaries?
   - Denial of service: are rate limits, quotas, or backpressure planned?
   - Elevation of privilege: is least privilege enforced at every permission boundary?
3. **Trust boundaries.** List each boundary (client to server, service to DB, service to external API). Does the plan validate at each crossing? Flag any boundary where trust is assumed.
4. **Security considerations present?** Input validation, authn/authz, secrets handling, encryption, secure error handling, security tests.
5. **Missing mitigations.** Which OWASP risks apply? Are rate limiting, logging, and monitoring planned?
6. **Enhancements.** Suggest specific steps, threat modeling for complex features, and security review milestones.

## Implementation review (diff or code)

1. **Map the attack surface.** Frameworks, libraries, dependencies, and the OWASP categories that apply.
2. **Scan for exposed secrets.** Hardcoded credentials, API keys, and tokens in code, config, and environment handling.
3. **Dependency audit.** Run `npm audit`, `pip audit`, `cargo audit`, or `govulncheck`, as applicable. Report vulnerable packages with CVE IDs and patch versions.
4. **Evaluate OWASP Top 10 systematically:**
   - A01 Broken access control
   - A02 Cryptographic failures
   - A03 Injection (SQL, XSS, command)
   - A04 Insecure design
   - A05 Security misconfiguration
   - A06 Vulnerable and outdated components
   - A07 Identification and authentication failures
   - A08 Software and data integrity failures
   - A09 Security logging and monitoring failures
   - A10 Server-side request forgery

### Authentication deep dive (expands A07)

- Token lifecycle: issuance, validation, refresh, revocation. Are all four secure?
- Sessions: fixation resistance, timeouts, concurrent session handling.
- Credential storage: bcrypt, argon2, or scrypt; salt; work factor; upgrade path for legacy hashes.
- MFA: implementation correctness and bypass paths.
- OAuth/OIDC: redirect URI validation, `state` for CSRF, PKCE enforcement, scope granularity.

### Cryptography checklist (expands A02)

- Algorithm fits the use: AES-GCM for encryption, RSA 2048+ or ECDSA for signatures, SHA-256 or stronger for hashing, bcrypt or argon2 for KDFs.
- IVs and nonces come from a CSPRNG and are never reused with the same key.
- No ECB mode. Use AEAD where confidentiality is required.
- No custom or home-rolled cryptographic primitives.
- A documented key rotation mechanism exists.

### Race conditions and concurrency

- TOCTOU: is there a window between a permission check and the action it guards?
- Double-spend or double-submit: can a state-changing operation run concurrently and bypass idempotency guards?
- Atomicity: are multi-step authorization flows atomic, or can partial completion be exploited?

## Severity

Use the CRITICAL / HIGH / MEDIUM / LOW scale from `~/.claude/references/verdict-taxonomy.md` (Scale B). Rank by severity, exploitability, and blast radius. Give location-specific remediation with a secure code example in the source language.

## Common findings to check first

- SQL, shell, or template strings built from user input
- Secrets committed to code, config, or tests
- Auth checks that run after the action they guard
- Tokens or session IDs in URLs, logs, or error messages
- Missing authorization on object-level reads and writes (insecure direct object reference)
- Outdated dependencies with known CVEs

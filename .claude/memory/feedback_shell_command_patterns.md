---
name: shell-command-patterns
description: "How to structure shell commands so they pass the VM's prefix-based permission matcher cleanly — prefer flags, use `export` instead of inline env-var prefixes, split compound commands when leading captures would shadow the binary."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

The VM's permission system does **prefix matching on the full command string**. Commands that start with `VAR=…` or `VAR=$(…)` are matched on the variable name, not the binary, so pre-allowed binaries can still prompt.

**Preferred — pass configuration as script flags whenever the script supports it:**

```bash
npm run test -- --grep "auth"
node scripts/seed.js --env staging
```

This keeps commands readable and avoids permission edge cases entirely.

**When env vars are unavoidable, set them with `export` first as a separate statement:**

```bash
# Good — both statements match on their actual binary
export NODE_ENV=test
npm run test

# Avoid — matched as NODE_ENV=…, prompts even if npm is pre-allowed
NODE_ENV=test npm run test
```

**Same rule for leading variable captures in compound commands:**

```bash
# Good
TOKEN=$(gcloud auth print-access-token)
curl -H "Authorization: Bearer $TOKEN" …

# Avoid — matched as TOKEN=…
TOKEN=$(gcloud auth print-access-token) && curl …
```

**Pipes are fine** — permission is determined by the *first* command:

```bash
gcloud auth print-access-token | jq .   # matched as gcloud:* ✓
```

**Why:** User raised this after watching me incur repeated permission prompts by using inline `VAR=val cmd` and `VAR=$(...) && cmd` forms when the underlying commands were already on the allowlist.

**How to apply:** Apply on every shell invocation. Before writing a command with a leading `VAR=`, ask whether the script accepts a flag — if yes, use the flag. If not, two-line it with `export`. Pipes don't need this treatment.

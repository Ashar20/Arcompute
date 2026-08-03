# Arcompute — Product Requirements Document

**Version:** 2.0
**Target:** Arc Hackathon (Encode Club × Circle) — Agentic Economy track
**Audience:** Coding agent executing the build. Every section is implementation-directive.

---

## 1. Summary

Arcompute turns deployed AI models into autonomous economic agents that fund their own training. Each model holds a Circle agent wallet on Arc. When the model's self-evaluation detects a capability gap, it autonomously purchases training data and storage using USDC nano payments, and every purchase produces an on-chain, cryptographically verifiable receipt binding the data, its price, and the paying agent.

Storage is Walrus. Privacy is envelope encryption gated by an on-chain allowlist. Every training run emits a signed proof linking the weights back to the exact data purchased.

---

## 2. Inherited defects — fix these first

The base codebase has three issues that must be resolved before feature work. They are not optional cleanup; two of them break the product's core claims.

### 2.1 Encryption keys are stored alongside ciphertext (CRITICAL)

Resolved in the current implementation: `WalrusStorage.ts` and `WalrusService.ts` no longer upload `encryptionKey`. Public Walrus payloads contain ciphertext, IV, authentication tag, nonce, and non-secret metadata only. The key remains in private local storage pending the full onchain wrapped-key registry described below.

This contradicts the product's central claim. Fix per §5 before building anything else.

### 2.2 Committed private key

`nautilus-backend/test-server/wallets/backend.json` contains a live private key committed to a public repository. Treat it as compromised.

- Add `**/wallets/*.json` and `**/.env` to `.gitignore`
- Regenerate via the existing `generate-backend-wallet.ts`
- Never reuse address `0x7bd198cc…`
- Do not rewrite git history; it is public and already indexed. Rotate, don't hide.

### 2.3 Frontend asserts a TEE that does not exist (CRITICAL)

The UI tells users their data is processed inside a secure enclave. No enclave exists — the backend is a plain Node/Express server, and there is no Rust server, Nitro code, attestation, or Ed25519 signing anywhere in the repository.

Strings to remove or rewrite:
- `frontend/components/Terminal.tsx` — "Connected to Secure TEE Enclave", "ENCLAVE: ACTIVE", "Processing in Secure Enclave", "Enclave Error", "Data strictly routed to Enclave. Platform has zero visibility."
- `frontend/app/page.tsx` — "LIVE ENCLAVE INTERFACE", "Enclave Latency", and the claim that only the user and the enclave hold the keys
- `frontend/app/chatbot/page.tsx` — "LIVE ENCLAVE INTERFACE", "ENCLAVE: {status}"

Combined with §2.1, the platform can currently decrypt every session while the interface states it has zero visibility. Replace with language matching what the system actually does once §5 and §6 land: client-side AES-256-GCM, keys wrapped to an on-chain allowlist, and training attested by a verified dstack CVM. Enclave language becomes accurate once §6 ships — until then it is false, so fix the strings in Phase 0 and reinstate accurate ones once §6 has shipped. Use "encrypted session" and "allowlist-gated" in place of every enclave reference. Grep `-i "enclave\|TEE\|nitro"` must return zero results in `frontend/` before submission.

### 2.4 Stale migration document

`MIGRATION_PLAN.md` describes a Sui→EVM migration as pending. It is complete — no `@mysten` imports remain, dependencies are `ethers`/`viem`/`wagmi` only, Solidity contracts are written and tested. Delete the file.

---

## 3. Naming and branding conventions

The delivered codebase is **Arcompute**. It reads as its own project, not a migration artifact.

- No prior branding anywhere: package names, module paths, class/function names, env vars, contract names, Docker tags, comments, or log output.
- Rename the legacy shared interface file and symbol to `IArcompute`; update all imports.
- Strip `@dev Port of the Sui Move … module to EVM` comments from `AccessControl.sol` and `FinetuneProofRegistry.sol`.
- Rename `nautilus-backend/` → `backend/`. The Nautilus TEE it referred to is gone (§6).
- No migration language in comments or docs: no "ported from", "previously", "formerly", "legacy".
- Commit messages describe behaviour, not conversion.

**Separate concern:** if the submission form asks whether the project builds on pre-existing work, answer accurately. Clean branding and honest disclosure are different things.

---

## 4. Component inventory

### Reuse unchanged
| Component | Path | Notes |
|---|---|---|
| WebSocket chat server | `C-S/src/services/WebSocketServer.ts` | Wallet-challenge auth is sound |
| Session lifecycle | `C-S/src/services/SessionManager.ts` | |
| Inference handler | `C-S/src/services/InferenceHandler.ts` | Docker model invocation |
| AES-256-GCM primitives | `C-S/src/services/EncryptionService.ts` | Crypto is correct; the *usage* is broken, not the primitives |
| LLM session evaluation | `backend/src/services/ModelService.ts` | Relevance scoring, ingest/review/skip thresholds |
| Frontend shell | `frontend/` | Next.js 16, wagmi, RainbowKit; repoint chain config |
| Docker + LoRA/PEFT | `test-model/` | |
| `ModelRegistry.sol` | `contracts/src/` | Deploy to Arc as-is |
| `AccessControl.sol` | `contracts/src/` | Correct as written — start *calling* it |
| `FinetuneProofRegistry.sol` | `contracts/src/` | ECDSA recovery + 24h window already implemented; extend, don't replace |

### Rewrite
| Component | Change |
|---|---|
| `WalrusStorage.ts` | Keep transport and index; change payload only — no key material in blobs (§7.2) |
| `WalrusService.ts` | Same change, backend side |
| Fine-tune trigger | Admin button → autonomous agent decision loop |
| Chain config | Arc testnet RPC, chain ID, USDC-as-gas |

### Build new
| Component | Purpose |
|---|---|
| `agent/` | Gap detection → discovery → policy → payment → ingest |
| `broker/` | Storage broker: x402 gate over Walrus, USDC in, signed blob receipt out |
| `marketplace/` | Circle marketplace discovery + x402 client |
| `contracts/src/KeyRegistry.sol` | Wrapped content keys, gated by AccessControl policy |
| `contracts/src/TrainingProofRegistry.sol` | Payment-bound training receipts |
| `contracts/src/AgentIdentity.sol` | ERC-8004 agent registration |
| `contracts/src/TrainingJobRegistry.sol` | ERC-8183 job lifecycle for bulk purchases |

---

## 5. Privacy architecture (restores the core claim)

Replace key-in-blob with envelope encryption. This makes `AccessControl.sol` load-bearing.

**Write path:**
1. Generate a random 256-bit content key `K`
2. Encrypt session/training data with AES-256-GCM under `K` → ciphertext, IV, authTag
3. Upload **ciphertext, IV and authTag only** to Walrus → blob ID. No key material leaves the encryption boundary.
4. Create or reference an AccessControl policy; for each authorised address, ECIES-encrypt `K` to that address's secp256k1 public key
5. Store wrapped keys in `KeyRegistry.sol`, indexed by `(blobId, recipient)`

**Read path:**
1. Fetch the blob from Walrus by blob ID (public retrieval is fine — it is opaque)
2. Call `KeyRegistry.getWrappedKey(blobId, msg.sender)`; contract reverts unless `AccessControl.hasAccess(policyId, msg.sender)`
3. Decrypt `K` locally with the caller's private key, then decrypt the payload

**Implementation notes:**
- Use `eciesjs` over secp256k1 — same curve as EVM keys, so wagmi/RainbowKit wallets work directly with no new key management
- Public keys are not derivable from an address alone. Require a one-time registration step where a user signs a known message; recover the public key from that signature and store it in `KeyRegistry`.
- Revocation removes the wrapped key from the registry. Be honest in the pitch: anyone who already decrypted retains the plaintext. Revocation is forward-looking only.
- `KeyRegistry` stores ciphertext-of-key on-chain. Wrapped keys are ~100 bytes; at demo scale gas is irrelevant on Arc, but note it as a production scaling consideration.

**Acceptance test — write this and make it pass:** an address absent from the policy fetches the blob directly from the Walrus aggregator, obtains the raw bytes, and cannot produce plaintext. Demo this live. It is the single most convincing thing you can show a judge about the privacy claim, and the base code would fail it today.

---

## 6. Verifiable compute — attested training via dstack

The original architecture used AWS Nitro Enclaves for attested training. The current code replaced that with a backend-wallet ECDSA signature, which proves who signed but not what executed. Restore real attestation using **Phala Cloud / dstack**.

This is a shipped feature, not a roadmap item. No Chainlink CRE anywhere in this build.

### 6.1 Why dstack

- VMM parses `docker-compose.yaml` directly; existing containers deploy unchanged
- Runs on Intel TDX (GCP) and **AWS Nitro Enclaves** — the same hardware family the original design used
- Local simulator (`phala simulator start`) means the full integration is developed with no TEE hardware; real deployment is the last step
- `report_data` binds arbitrary bytes into the attestation quote — this is the hook that ties the quote to a specific training run
- Verification via `dcap-qvl`, `dstack-verifier`, or Trust Center; `DstackApp.sol` exists for on-chain verification

### 6.2 Design

**Training manifest.** Every run emits a manifest containing:
- base model hash
- ordered list of training-data blob IDs consumed
- hyperparameters and random seed
- library versions
- the `TrainingReceipt` IDs that paid for the data

`manifestHash = keccak256(canonicalJSON(manifest))`

**Attested execution.** The fine-tune container runs inside a dstack CVM with the dstack socket mounted:
```yaml
services:
  finetune:
    image: arcompute/finetune:latest
    volumes:
      - /var/run/dstack.sock:/var/run/dstack.sock
```
On completion the container requests a TDX quote with `report_data = manifestHash`.

**Proof submission.** Submit `{ manifest, manifestHash, quote, weightsHash }` to `TrainingProofRegistry`. Store the quote on Arc, or its hash plus a Walrus blob ID pointing at the full quote if size is a concern.

**Verification.** Backend verifier service runs `dcap-qvl` against the quote and checks measurement, TCB status, and that `report_data` equals the submitted `manifestHash`. Dashboard surfaces verified/unverified per proof. If Phase 7 finishes early, wire `DstackApp.sol` for on-chain verification instead of off-chain.

This yields a genuinely strong claim: the weights were produced by attested code, in verified hardware, from exactly the data the agent paid for — with the payment receipts and the attestation bound by the same hash.

### 6.3 Feasibility spike — run this before any other work

dstack is the highest-risk external dependency in the build. Prove it on real hardware first. Do not develop against the simulator and discover a deployment problem later; the simulator validates the integration pattern but tells you nothing about access, cost, or whether a fine-tune actually completes inside a CVM.

**Timebox: half a day. Hard stop.**

**Step 1 — Access.** Create a Phala Cloud account, confirm credits or free-tier eligibility, install the CLI (`npm install -g phala`), `phala auth login`. If you cannot reach a deployable state here, stop and take the §6.5 decision.

**Step 2 — Trivial attestation.** Deploy a minimal container that mounts `/var/run/dstack.sock` and requests a quote with a known constant in `report_data`. Follow `dstack-examples/tutorial/01-attestation-oracle`.

**Step 3 — Verify the quote.** Run `dcap-qvl` against it. Confirm the quote verifies, `report_data` matches the constant you set, and record the TCB status.

**Step 4 — Real fine-tune inside a CVM.** This is the step that actually decides feasibility. Containerise the existing fine-tune, deploy it to a CPU CVM, run one small LoRA pass end to end, and record wall-clock time. A quote that verifies around a workload that cannot finish is not a working feature.

**Pass criteria — all four required:**
- Deployment succeeds on real hardware
- Quote verifies with `report_data` under your control
- A LoRA fine-tune completes inside the CVM on CPU
- Total fine-tune time is short enough to sit inside a live demo, or can be pre-run with the quote shown after the fact

Only after all four pass does the rest of the build proceed on the assumption that §6 ships.

### 6.4 Constraints — read before scoping

- **Use CPU TEE, not GPU TEE.** GPU CVMs require large instance types and are costly. Keep the demo model small enough to LoRA fine-tune on CPU inside the CVM. Confirm this against the base model during the §6.3 spike, not later.
- **The simulator is a debugging aid, not a deliverable.** Use it to iterate on the integration once real deployment is proven. Never present simulator output as attested execution.
- **TCB status matters.** A quote that verifies but reports an out-of-date TCB is not a clean attestation. Surface TCB status explicitly in the dashboard rather than reducing verification to a green tick.
- Do not attempt zkML proofs of training. Proving a fine-tune in zero knowledge is research-grade work and will not complete in hackathon time.

### 6.5 If the spike fails

Take the decision immediately; do not retry past the timebox.

**Option A — Marlin Oyster.** Nitro-based serverless enclaves, closest to the original architecture. Re-run the §6.3 spike against it with the same four pass criteria and the same half-day timebox. One substitution attempt only.

**Option B — ship without hardware attestation.** Keep the manifest as a standalone feature: emit it, hash it, store the hash on-chain, and provide a verifier script that re-runs training from the manifest and compares weight hashes. Label proofs "operator-attested, reproducible" in UI and pitch. This is a real, checkable property and an honest claim — it is materially weaker than attestation and must not be described as a TEE.

Under Option B, the §2.3 frontend strings stay removed permanently.

## 7. Storage layer — Walrus

Storage stays on Walrus. It already works, it needs no wallet or token handling, and the existing implementation is sound apart from the key-handling defect in §2.1.

### 7.1 How it currently works

`C-S/src/services/WalrusStorage.ts` talks to Walrus over plain HTTP:
- `PUT {publisherUrl}/v1/blobs?epochs=N` → returns a blob ID
- `GET {aggregatorUrl}/v1/blobs/{blobId}` → returns bytes

No Sui SDK, no wallet, no WAL tokens in the client. Public testnet publishers absorb the storage cost. Keep this — it is the simplest storage path available and removes an entire class of failure from the build.

### 7.2 What changes

Only the payload. The transport, blob-ID handling, and local index stay as written.

**Today** `saveSession()` uploads `{ encryptedData, encryptionKey, iv, authTag, nonce, sessionId }`. The key travels with the ciphertext.

**After §5** it uploads ciphertext, IV, and authTag only. Key material never enters the blob; wrapped keys live in `KeyRegistry.sol` behind the AccessControl policy.

Corresponding change on the read path: `loadSession()` fetches the blob, then fetches the wrapped key from chain, then decrypts. Retrieval of the blob itself stays public — that is fine, because the blob is opaque without the key.

### 7.3 Constraints

- **Epoch expiry.** Walrus blobs are stored for a fixed number of epochs (`WALRUS_EPOCHS` in config). Set it high enough to outlast judging. Verify the current value early; a demo whose data expired mid-event is unrecoverable.
- **Public publisher reliability.** Public testnet publishers occasionally rate-limit or go down. Confirm the configured publisher and aggregator URLs are live at the start of the build and again on demo day. Keep a second publisher URL in config as a fallback.
- **Fallback.** If Walrus is unavailable on demo day, the broker's backend swaps to local disk behind the same interface with no other changes. Do not spend more than half a day debugging storage.

---

## 8. Storage Broker

**What it is:** an x402-gated service that makes storage purchasable in USDC inside Arc's agentic economy, and issues signed receipts binding payment to stored content.

**Honest framing — read this before writing the pitch.** Walrus writes are free over the public publisher. The broker is therefore a payment and receipt layer, not a bridge: it does not solve cross-chain settlement and must not be described as doing so. What it genuinely provides is the verifiable binding of a USDC payment to a specific stored blob — an agent-legible receipt proving what was paid for what. That binding is the product, and nothing else in the ecosystem offers it. Pitch that, and a judge reading the code finds exactly what you claimed.

**Design:**
- Node service, `POST /store` behind an x402 payment gate
- On paid request: accept ciphertext → store via the existing Walrus client → return `{ blobId, receipt }`
- ECDSA receipt over `(ciphertextHash, blobId, amountUSDC, payerAgent, timestamp)`
- `GET /retrieve/:blobId`, also x402-gated — retrieval is itself a nano-payment event
- Registers as a listing on the Circle agent marketplace

**Reuse:** the x402 gate and payment-to-storage binding patterns exist in the StorKeep codebase. Lift the x402 and receipt-signing logic; ignore everything deal- and renewal-specific, which does not apply to Walrus.

**Pricing:** 0.001 USDC per store, 0.0001 USDC per retrieve. Arbitrary, demonstrates micropayment economics.

**Margin:** the broker collects USDC and pays nothing for storage. Do not present this as an economic model — label it clearly in the dashboard as a demonstration of the payment rail, not a business. Overstating it invites exactly the question you don't want.

---

## 9. The agent loop (primary demo path)

The single loop that must work end to end. Build nothing else until this is green.

**Step 1 — Gap detection.** Invert the existing evaluation logic: instead of scoring incoming sessions against model needs, aggregate recent inference sessions and compute coverage per declared focus area. Below threshold (default 60) raises a gap.
→ `{ modelId, focusArea, coverageScore, estimatedSamplesNeeded }`

**Step 2 — Discovery.** Query the Circle agent marketplace for services matching the focus area. Rank by price-per-unit and ERC-8004 reputation.

**Step 3 — Policy check.** Validate against spend policy before any spend:
- `maxPerTransaction` (default 0.05 USDC)
- `maxPerEpoch` (default 1.00 USDC / 24h)
- `providerAllowlist` (empty = any marketplace-registered provider)
- `requireHumanApproval` above 0.25 USDC

Keep the approval gate. It mirrors the human-in-the-loop pattern Circle's team demoed and it de-risks the autonomous-spending narrative.

**Step 4 — Purchase.** Call the provider's x402 endpoint; provider returns 402 with terms; agent signs an offchain nano payment via Circle Gateway; provider returns the payload.

**Step 5 — Encrypt and store.** Envelope-encrypt per §5. Pay the broker (x402) to persist ciphertext on Walrus. Wrapped keys → `KeyRegistry`.

**Step 6 — Proof.** Submit to `TrainingProofRegistry`:
```solidity
struct TrainingReceipt {
    uint256 modelId;
    bytes32 dataHash;        // hash of ciphertext
    string  blobId;          // Walrus blob ID
    address providerWallet;
    uint256 amountPaid;      // USDC, 6 decimals
    uint256 timestamp;
    bytes32 manifestHash;    // bound into the TDX quote report_data (§6)
    bytes   agentSignature;
}
```
Verify the signature recovers to the agent's registered ERC-8004 address; reuse the existing 24-hour window logic.

**Step 7 — Ingest.** Append the blob ID to the model's `trainingData`. Existing LoRA pipeline runs unchanged. The post-training proof references the consumed `TrainingReceipt` IDs, closing payment → weights.

---

## 10. Contracts

Deploy to Arc testnet with the existing Foundry setup. Arc is EVM-compatible; the toolchain works unchanged.

| Contract | Status | Notes |
|---|---|---|
| `ModelRegistry.sol` | Existing | Deploy as-is |
| `AccessControl.sol` | Existing | Deploy as-is; start calling it from the storage path |
| `FinetuneProofRegistry.sol` | Existing | Extend with payment-receipt linkage |
| `KeyRegistry.sol` | New | Wrapped content keys + public-key registration, gated by AccessControl |
| `TrainingProofRegistry.sol` | New | §9 Step 6 |
| `AgentIdentity.sol` | New | ERC-8004 registration, reputation events |
| `TrainingJobRegistry.sol` | New | ERC-8183 job lifecycle |

**Nano vs job threshold:** purchases under 0.01 USDC settle by nano payment only. Above 0.01 USDC create an ERC-8183 job with escrow. This exercises both primitives without either feeling bolted on.

---

## 11. Dashboard

Extend the existing admin panel. This is the demo surface — judges watch it.

1. Agent wallet balance (USDC on Arc), ticking down live
2. Gap detection feed — focus area, coverage score
3. Payment stream — each nano payment with amount and provider
4. Proof ledger — receipts with tx hash, linked to Blockscout
5. Training status — data ingested, fine-tune triggered, weights updated
6. Human approval queue — pending purchases, approve/reject
7. **Access denial demo** — the §5 acceptance test, as a live panel

Reuse the seller-dashboard pattern from Circle's `arc-nano-payments` sample for the payment feed; it is built for exactly this visual.

---

## 12. Build order

**Phase 0 — dstack feasibility spike (§6.3)**
Half a day, hard stop. Gate the entire build on the four pass criteria. If it fails, take the §6.5 decision before writing any other code.

**Phase 1 — Hygiene**
1. Rotate the committed key; gitignore secrets
2. Apply §3 naming rules; delete `MIGRATION_PLAN.md`
3. Strip false enclave claims from the frontend (§2.3)
4. Verify searches for prior branding and obsolete enclave terminology are both clean

**Phase 2 — Foundation**
5. Point chain config at Arc testnet; verify RPC
6. Deploy `ModelRegistry`, `AccessControl` to Arc; confirm unchanged behaviour
7. Verify chat → encrypt → store → evaluate runs end to end on Arc

*Gate: existing stack works on Arc before new code.*

**Phase 3 — Privacy fix**
8. Build `KeyRegistry.sol`; implement public-key registration
9. Rewrite storage path for envelope encryption
10. Write and pass the §5 acceptance test

*Gate: the privacy claim is true before anything is built on top of it.*

**Phase 4 — Storage payload fix**
11. Apply the §7.2 payload change to `WalrusStorage.ts` and `WalrusService.ts`
12. Verify publisher/aggregator liveness and epoch setting (§7.3)
13. Build broker from StorKeep x402 patterns; register as marketplace listing

**Phase 5 — Circle agent stack**
14. Agent wallet doing a USDC transaction on Arc testnet, in isolation
15. Nano payment buyer/seller loop running locally
16. Circle Platform CLI wired into the dev environment

*Gate: nano payments work standalone before integration.*

**Phase 6 — Agent loop**
17. Gap detection, discovery, spend policy, approval queue
18. Wire the full §9 loop

*Gate: one complete autonomous cycle, no manual intervention.*

**Phase 7 — Proofs**
19. Deploy `AgentIdentity`, `TrainingJobRegistry`, `TrainingProofRegistry`
20. Wire receipt emission; verify on Blockscout
21. Manifest generation, dstack attestation, and quote verification (§6)

**Phase 8 — Demo**
22. Build the seven dashboard panels
23. Seed the demo scenario: model with a deliberate gap, funded wallet, live provider
24. **Record a backup video.** Do not rely on live testnets during judging.

---

## 13. Demo script

1. Model answers poorly on the seeded gap topic
2. Gap detection fires; coverage score drops below threshold
3. Agent discovers a provider; policy check passes
4. Payment stream lights up — nano payments firing, balance dropping, gasless
5. Ciphertext stored on Walrus, blob ID returned
6. **Unauthorised address fetches the blob directly from the aggregator, gets opaque bytes, cannot decrypt**
7. Proof lands on Arc — click through to Blockscout, show amount and provider
8. Fine-tune triggers; model answers the same question correctly
9. Close on the proof ledger: every answer traceable to a purchase, a price, and a provider

---

## 14. Scope guardrails

**Out of scope — do not build:**
- Selling Arcompute's own evaluation service as a marketplace listing (roadmap)
- Zero-knowledge proofs of training — ECDSA plus manifest is sufficient; ZK is scope creep
- Multi-model orchestration, agent-to-agent negotiation
- Deal renewal, treasury rebalancing
- Chainlink CRE — not used in this build at all
- CCTP cross-chain USDC unless a specific demo need emerges

**Disclose honestly rather than hide:**
- If the demo runs on the dstack simulator rather than real TEE hardware, say so explicitly (§6.4)
- Broker treasury is faucet-funded; production needs automated acquisition
- Revocation is forward-looking only (§5)
- Marketplace providers in the demo may be Circle's sample services
- Gap detection is coverage heuristic, not a rigorous capability benchmark
- The broker is a payment and receipt layer, not cross-chain settlement (§8)

---

## 15. Track requirements checklist

- [ ] **Agent wallet** — model-agent holds and spends USDC autonomously
- [ ] **Nano payments** — sub-cent gasless payments via Circle Gateway
- [ ] **Marketplace** — agent discovers services; broker registered as a listing
- [ ] **Circle Platform CLI** — used in the build workflow
- [ ] **Circle Skills** — used where integration patterns apply
- [ ] Decision logic tied to real signals (coverage score → purchase)
- [ ] Demonstrable autonomy with bounded policy
- [ ] All USDC operations settle on Arc

---

## 16. References

- Arc docs — https://docs.arc.network/
- Sample apps — https://docs.arc.network/arc/references/sample-applications
- Agentic economy — https://docs.arc.network/build/agentic-economy
- ERC-8004 agent registration — https://docs.arc.network/arc/tutorials/register-your-first-ai-agent
- ERC-8183 jobs — https://docs.arc.network/arc/tutorials/create-your-first-erc-8183-job
- Arc MCP server — https://docs.arc.network/ai/mcp
- Circle developer platform — https://developers.circle.com/
- Build on Circle Discord — https://discord.com/invite/buildoncircle
- Build on Arc Discord — https://discord.com/invite/buildonarc


---

## Appendix A — Mechanical execution steps

Concrete, runnable steps for Phases 1 and 3. Verified against the actual repository contents.

### A.1 Secrets (Phase 1)

```bash
git rm --cached backend/test-server/wallets/backend.json
git rm --cached backend/test-server/.env
rm -f backend/test-server/wallets/backend.json backend/test-server/.env

cat >> .gitignore <<'EOF'

# secrets — never commit
**/wallets/*.json
**/.env
!**/env.template
EOF
```

Regenerate the backend wallet with `npx ts-node backend/test-server/generate-backend-wallet.ts`. Recreate `.env` from `env.template`. Do not rewrite git history — the old key is public and indexed; rotation is the fix, concealment is not.

### A.2 Renames (Phase 1)

```bash
rm -f MIGRATION_PLAN.md
mv nautilus-backend backend
Rename the legacy shared interface file to `contracts/src/interfaces/IArcompute.sol`
```

The legacy interface symbol is referenced in seven files — update all of them:
```
contracts/src/interfaces/IArcompute.sol
contracts/src/ModelRegistry.sol
contracts/src/AccessControl.sol
contracts/src/FinetuneProofRegistry.sol
contracts/test/AccessControl.t.sol
contracts/test/FinetuneProofRegistry.t.sol
contracts/test/ModelRegistry.t.sol
```
Rename the legacy interface symbol to `IArcompute` and fix import paths. Also strip the `@dev Port of the Sui Move … module to EVM` doc comments from `AccessControl.sol` and `FinetuneProofRegistry.sol`.

Update `package.json` name fields, README, and `DEPLOYMENT.md`. Then verify:
```bash
Search the repository case-insensitively for any prior branding and confirm it returns nothing
rg -i nautilus .      # must return nothing
```

### A.3 False enclave claims (Phase 1)

Four frontend files assert a TEE that does not exist:

| File | Strings |
|---|---|
| `frontend/components/Terminal.tsx` | "Connected to Secure TEE Enclave", "ENCLAVE: ACTIVE", "Processing in Secure Enclave", "Enclave Error: Inference interrupted", "Data strictly routed to Enclave. Platform has zero visibility." |
| `frontend/app/page.tsx` | "LIVE ENCLAVE INTERFACE", "Enclave Latency", "never decrypts the payload … only the user and the enclave hold the keys" |
| `frontend/app/chatbot/page.tsx` | "LIVE ENCLAVE INTERFACE", "ENCLAVE: {status}" |
| `frontend/app/types.ts` | enum member `PROCESSING_TEE` |

Replace with language describing what the system actually does after §5: "Encrypted session", "SESSION: ACTIVE", "Encrypting session", "Keys held by allowlisted addresses only". Rename `PROCESSING_TEE` → `PROCESSING_ENCRYPTED`.

Reinstate accurate attestation language only after §6 ships, and only if it ships. Verify:
```bash
rg -i "enclave|nitro" frontend/   # must return nothing
```

### A.4 Envelope encryption (Phase 3)

**Type change** — `C-S/src/types/session.types.ts`:

```ts
export interface EncryptedSession {
    encryptedData: string;   // Base64 AES-256-GCM ciphertext
    iv: string;              // Base64 IV
    authTag: string;         // Base64 GCM auth tag
    blobId: string;          // Walrus blob ID
    nonce: string;
    sessionId: string;
    policyId: string;        // AccessControl policy governing this session
    // encryptionKey REMOVED — never colocated with ciphertext
}
```

**Write path** — `C-S/src/services/WalrusStorage.ts::saveSession()`. The blob payload becomes:
```ts
{ encryptedData, iv, authTag, nonce, sessionId }
```
`encryptionKey` must not appear. After upload, ECIES-wrap the content key to each address on the policy and submit to `KeyRegistry`.

**Read path** — `loadSession()`. Fetch blob → call `KeyRegistry.getWrappedKey(blobId, caller)` → ECIES-decrypt the content key locally → AES-decrypt the payload. The existing `EncryptionService.decryptSession()` is unchanged; only key acquisition moves.

**Same change** in `backend/test-server/src/services/WalrusService.ts`.

**Library:** `eciesjs` over secp256k1 — same curve as EVM keys, so wagmi/RainbowKit wallets work with no new key management.

**Public key registration:** public keys are not derivable from an address alone. Add a one-time step where the user signs a fixed message; recover the public key from the signature and store it in `KeyRegistry`.

### A.5 KeyRegistry.sol (Phase 3)

```solidity
interface IKeyRegistry {
    /// One-time registration of the caller's secp256k1 public key
    function registerPublicKey(bytes calldata pubKey) external;
    function getPublicKey(address account) external view returns (bytes memory);

    /// Store an ECIES-wrapped content key for a recipient
    function storeWrappedKey(
        string calldata blobId,
        address recipient,
        bytes calldata wrappedKey,
        bytes32 policyId
    ) external;

    /// Reverts unless AccessControl.hasAccess(policyId, msg.sender)
    function getWrappedKey(string calldata blobId, address recipient)
        external view returns (bytes memory);

    function revokeWrappedKey(string calldata blobId, address recipient) external;
}
```

`getWrappedKey` must consult `AccessControl` on every call — that is the entire point of the change. Revocation deletes the wrapped key; anyone who already decrypted retains plaintext, so revocation is forward-looking only. Say so in the pitch.

### A.6 Acceptance test (Phase 3 gate)

Write this test and make it pass before proceeding:

1. Create a session as address A, under a policy containing only A
2. Read the blob ID from the on-chain record
3. As address B (not on the policy), fetch the blob directly from the Walrus aggregator over HTTP
4. Assert the response is non-empty (retrieval is public) **and** cannot be decrypted
5. Assert `KeyRegistry.getWrappedKey(blobId, B)` reverts

The current code fails this test. Passing it is what makes the privacy claim true, and step 3 is the most convincing thirty seconds available in the demo.

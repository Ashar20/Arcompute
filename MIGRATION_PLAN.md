# Arcompute Migration Plan: Sui/SEAL/Nautilus → EVM + Chainlink CRE

## Executive Summary

Migrate Arcompute from a Sui-native stack (Sui blockchain, SEAL encryption, Nautilus TEE, Walrus storage) to an EVM-based stack using Chainlink CRE for orchestration, confidential compute, and verifiable proofs. SEAL is fully removed — encryption shifts to standard cryptography (AES-256-GCM + ECIES) with access control enforced via Solidity smart contracts and Chainlink CRE workflows.

---

## Current Architecture (What We're Removing)

| Layer | Current Tech | Role |
|-------|-------------|------|
| Blockchain | **Sui** (Move contracts) | Model registry, allowlists, proof storage |
| Encryption | **SEAL** (@mysten/seal) | Threshold encryption of sessions & model data |
| Key Management | **SEAL Key Servers** (Mysten testnet) | Distributed key generation, threshold decryption |
| TEE / Proofs | **Nautilus** (AWS Nitro Enclaves) | Ed25519 proof generation, attestation |
| Storage | **Walrus** | Decentralized encrypted blob storage |
| Wallet | **@mysten/dapp-kit** | Sui wallet connection |
| Smart Contracts | **Move** (.move files) | model_registry, allowlist, seal_policy, finetune_registry, enclave |

---

## Target Architecture (What We're Adding)

| Layer | New Tech | Role |
|-------|----------|------|
| Blockchain | **EVM chain** (Ethereum/Base/Arbitrum) | Model registry, allowlists, proof storage |
| Encryption | **AES-256-GCM + ECIES** (standard crypto) | Encrypt sessions & model data client-side |
| Key Management | **Chainlink Vault DON** + on-chain access control | Threshold-encrypted secrets, access-gated decryption |
| TEE / Proofs | **Chainlink Confidential Compute** (CRE workflows) | Verifiable off-chain compute, signed reports delivered on-chain |
| Storage | **IPFS/Arweave** (or keep Walrus) | Encrypted blob storage (CRE has no storage layer) |
| Wallet | **wagmi/viem** or **RainbowKit** | EVM wallet connection (MetaMask, WalletConnect) |
| Smart Contracts | **Solidity** (.sol files) | ModelRegistry, AccessControl, FinetuneProofRegistry |
| Orchestration | **Chainlink CRE** (workflows compiled to WASM) | Cross-chain reads/writes, event triggers, consensus |

---

## Inventory of Files to Remove/Replace

### Files to DELETE entirely

```
# All Move smart contracts & configs (10 .move files, 8 Move.toml files)
contracts/                                          # entire directory
C-S/move-contract-example/                          # entire directory
nautilus-backend/move/                              # entire directory (enclave, finetune-registry, seal-policy, twitter-example, weather-example)
nautilus-backend/test-server/move-contract-example/ # entire directory

# Nautilus Rust TEE server
nautilus-backend/src/nautilus-server/               # entire directory (Rust Axum + Nautilus)

# Nautilus shell scripts
nautilus-backend/configure_enclave.sh
nautilus-backend/expose_enclave.sh
nautilus-backend/register-finetune-enclave.sh
nautilus-backend/start-local-test.sh
nautilus-backend/update_weather.sh
nautilus-backend/test-complete-flow.sh
nautilus-backend/Containerfile
nautilus-backend/rust-toolchain.toml
```

### Files to REWRITE (heavy Sui/SEAL dependencies)

| File | Current Role | Migration Action |
|------|-------------|-----------------|
| `nautilus-backend/test-server/src/services/SealService.ts` | SEAL encrypt/decrypt | **Replace** with `EncryptionService.ts` using AES-256-GCM + ECIES |
| `nautilus-backend/test-server/src/services/SuiService.ts` | Sui on-chain calls (register model, store proofs, allowlists) | **Replace** with `EvmService.ts` using ethers.js/viem |
| `nautilus-backend/test-server/src/services/PolicyDeployer.ts` | Deploy Move contracts via `sui move build` | **Replace** with Hardhat/Foundry deployment scripts |
| `nautilus-backend/test-server/src/services/ModelService.ts` | Uses Ed25519Keypair, references Move contracts | **Rewrite** to use EVM keypairs and Solidity contracts |
| `nautilus-backend/test-server/src/index.ts` | SuiClient, SealClient, key server configs | **Rewrite** to use ethers.js provider + CRE SDK |
| `nautilus-backend/test-server/generate-backend-wallet.js` | Generates Sui Ed25519 keypair | **Replace** with EVM wallet generation |
| `C-S/src/services/SealEncryption.ts` | SEAL encrypt/decrypt sessions | **Replace** with `EncryptionService.ts` (AES-256-GCM) |
| `C-S/src/services/WalletManager.ts` | Sui Ed25519Keypair management | **Replace** with EVM wallet management (ethers.js Wallet) |
| `C-S/src/index.ts` | SuiClient + SEAL key server setup | **Rewrite** with EVM provider |
| `frontend/app/providers.tsx` | SuiClientProvider, WalletProvider from @mysten/dapp-kit | **Replace** with WagmiProvider + RainbowKitProvider |
| `frontend/components/CyberConnectButton.tsx` | ConnectButton from @mysten/dapp-kit | **Replace** with RainbowKit ConnectButton |
| `frontend/components/ModelRegistry.tsx` | useCurrentAccount, useSignAndExecuteTransaction from dapp-kit | **Rewrite** with wagmi hooks (useAccount, useWriteContract) |
| `frontend/components/ModelRegister.tsx` | useCurrentAccount, useSignAndExecuteTransaction | **Rewrite** with wagmi hooks |
| `frontend/hooks/useWebSocketChat.ts` | useCurrentAccount, useSignPersonalMessage from dapp-kit | **Rewrite** with wagmi hooks (useAccount, useSignMessage) |
| `frontend/app/chatbot/page.tsx` | useCurrentAccount from dapp-kit | **Rewrite** with useAccount from wagmi |
| `frontend/app/admin/page.tsx` | useCurrentAccount from dapp-kit | **Rewrite** with useAccount from wagmi |
| `frontend/app/admin/register-model/page.tsx` | useCurrentAccount from dapp-kit | **Rewrite** with useAccount from wagmi |
| `frontend/lib/decryptionService.ts` | SealClient, SuiClient, SessionKey | **Rewrite** with AES-256-GCM decryption |

### Package dependencies to REMOVE

**frontend/package.json:**
- `@mysten/dapp-kit` → replace with `wagmi`, `viem`, `@rainbow-me/rainbowkit`
- `@mysten/seal` → remove (use native crypto or `@noble/ciphers`)
- `@mysten/sui` → remove (use `viem` or `ethers`)

**C-S/package.json:**
- `@mysten/seal` → remove
- `@mysten/sui` → remove
- `@mysten/sui.js` → remove
- Add: `ethers` or `viem`, `@noble/ciphers` (for AES-GCM)

**nautilus-backend/test-server/package.json:**
- `@mysten/seal` → remove
- `@mysten/sui` → remove
- `@mysten/sui.js` → remove
- Add: `ethers` or `viem`, `@chainlink/cre-sdk`, `hardhat` (dev)

**nautilus-backend/src/nautilus-server/Cargo.toml:**
- Entire crate is deleted (Nautilus Rust server removed)

### Documentation to UPDATE
- `README.md` — full rewrite of architecture, setup instructions, dependencies
- `DEPLOYMENT.md` — rewrite for EVM contract deployment + CRE workflow deployment

---

## New Files to CREATE

### Solidity Smart Contracts (`contracts/`)

```
contracts/
  src/
    ModelRegistry.sol        # Port of model_registry.move
    AccessControl.sol        # Port of allowlist.move (replaces seal_policy)
    FinetuneProofRegistry.sol # Port of finetune_registry.move
    IReceiver.sol            # Chainlink CRE report receiver interface
  test/
    ModelRegistry.t.sol
    AccessControl.t.sol
    FinetuneProofRegistry.t.sol
  script/
    Deploy.s.sol
  foundry.toml              # or hardhat.config.ts
```

**ModelRegistry.sol** — equivalent functionality:
- `registerModel(modelId, owner, metadataHash, dockerfileHash)`
- `updateAllowlist(modelId, addresses[])`
- `isServerAllowed(modelId, address) → bool`
- `getModel(modelId) → Model`
- Events: `ModelRegistered`, `AllowlistUpdated`
- Uses OpenZeppelin `Ownable`, `AccessControl` or custom allowlist mapping

**FinetuneProofRegistry.sol** — equivalent functionality:
- `storeProof(modelId, timestamp, sessionHashes[], signature)` — receives signed reports from CRE
- Implements `IReceiver.onReport()` for Chainlink CRE delivery
- Verifies ECDSA signatures (instead of Ed25519)
- Events: `ProofStored`

**AccessControl.sol** — replaces SEAL allowlist:
- `grantAccess(dataId, address)`
- `revokeAccess(dataId, address)`
- `hasAccess(dataId, address) → bool`
- Owner-managed per-model access lists

### Chainlink CRE Workflows (`cre-workflows/`)

```
cre-workflows/
  src/
    finetune-proof.ts       # Workflow: generate & deliver fine-tuning proofs
    session-evaluator.ts    # Workflow: evaluate sessions for model relevance
  package.json              # @chainlink/cre-sdk dependency
  tsconfig.json
```

**finetune-proof.ts** — replaces Nautilus TEE proof generation:
- Triggered by EVM log (admin initiates fine-tune)
- Reads session hashes from on-chain
- Computes proof hash + signs via DON consensus
- Delivers ABI-encoded report to FinetuneProofRegistry.sol via KeystoneForwarder
- BFT consensus replaces single-TEE trust model

**session-evaluator.ts** — optional CRE workflow:
- Triggered on cron or event
- Fetches model metadata from on-chain
- Calls external AI evaluation API (HTTP capability)
- Writes relevance scores back on-chain

### Backend Services (replacements)

```
nautilus-backend/test-server/src/services/
  EvmService.ts             # Replaces SuiService.ts — ethers.js/viem contract calls
  EncryptionService.ts      # Replaces SealService.ts — AES-256-GCM + ECIES
  CREService.ts             # New — interact with Chainlink CRE workflows
```

### Frontend (replacements)

```
frontend/app/providers.tsx           # WagmiProvider + RainbowKitProvider
frontend/components/ConnectButton.tsx # RainbowKit ConnectButton
frontend/lib/encryption.ts           # Client-side AES-256-GCM encrypt/decrypt
```

---

## Encryption Migration: SEAL → AES-256-GCM + On-Chain Access Control

SEAL provided: threshold encryption + on-chain policy-gated decryption.

**Replacement approach:**

1. **Encrypt data** with AES-256-GCM (random symmetric key per session/model)
2. **Encrypt the AES key** with the recipient's public key (ECIES / ECDH + AES)
3. **Store encrypted data** on IPFS/Arweave (or keep Walrus)
4. **Store encrypted key + access list** on-chain in AccessControl.sol
5. **Decryption flow**: check `hasAccess()` on-chain → if authorized, retrieve encrypted key → decrypt with private key → decrypt data

For multi-party access (equivalent to SEAL's threshold decryption with allowlists):
- Encrypt the AES key separately for each authorized address
- Store `mapping(bytes32 dataId => mapping(address => bytes encryptedKey))` on-chain or off-chain
- When access is granted, encrypt the AES key for the new address and store it

For **Chainlink Vault DON** integration (optional, adds decentralization):
- Store the AES key as a threshold-encrypted secret in Vault DON
- CRE workflow checks on-chain access control before releasing key shares
- Only available when Confidential Compute exits Early Access

---

## Chainlink CRE: Available Operations & How They Map

| CRE Capability | SDK Function | Replaces |
|---------------|-------------|----------|
| **EVM Read** | `evmClient.read()` | SuiClient.devInspectTransactionBlock |
| **EVM Write** | `evmClient.write()` / report delivery | SuiClient.signAndExecuteTransaction |
| **HTTP Client** | `httpClient.fetch()` | Direct API calls from Nautilus TEE |
| **Confidential HTTP** | `confidentialHTTPClient.fetch()` | SEAL-encrypted API calls |
| **Cron Trigger** | `cronTrigger()` | Manual cron jobs |
| **EVM Log Trigger** | `evmLogTrigger()` | Manual event polling |
| **HTTP Trigger** | `httpTrigger()` | REST API endpoints |
| **Consensus** | `consensusMedianAggregation()` / `consensusIdenticalAggregation()` | Single Nautilus TEE attestation |
| **Report Generation** | ABI-encoded signed reports → KeystoneForwarder → consumer contract | Nautilus Ed25519 proofs submitted via SuiService |
| **Secrets** | Vault DON threshold encryption | SEAL key servers |

---

## Migration Phases

### Phase 1: Smart Contracts (Solidity)
**Goal:** Port all Move contracts to Solidity, deploy on testnet.

1. Write `ModelRegistry.sol` — direct port of `model_registry.move`
2. Write `AccessControl.sol` — replaces `allowlist.move` + `seal_policy.move`
3. Write `FinetuneProofRegistry.sol` — port of `finetune_registry.move`, add `IReceiver` for CRE
4. Write tests (Foundry or Hardhat)
5. Deploy to EVM testnet (Sepolia, Base Sepolia, or Arbitrum Sepolia)
6. Delete `contracts/` (Move), `nautilus-backend/move/`

### Phase 2: Backend Services
**Goal:** Replace Sui/SEAL services with EVM/crypto equivalents.

1. Create `EvmService.ts` — use ethers.js or viem to call Solidity contracts
   - `registerModel()`, `getModels()`, `updateAllowlist()`, `storeFineTuneProof()`, `getFineTuneProofs()`
2. Create `EncryptionService.ts` — AES-256-GCM encrypt/decrypt
   - `encrypt(data, publicKeys[])` → `{ encryptedData, encryptedKeys[] }`
   - `decrypt(encryptedData, encryptedKey, privateKey)` → plaintext
3. Rewrite `index.ts` — remove SuiClient/SealClient, use ethers.js Provider + Wallet
4. Update `ModelService.ts` — remove Sui keypair references
5. Rewrite `generate-backend-wallet.js` — generate EVM wallet
6. Update `package.json` — remove @mysten/*, add ethers/viem
7. Delete `SealService.ts`, `SuiService.ts`, `PolicyDeployer.ts`

### Phase 3: C-S (Chat/Session) Server
**Goal:** Replace SEAL encryption with standard crypto.

1. Rewrite `SealEncryption.ts` → `EncryptionService.ts` (AES-256-GCM)
2. Rewrite `WalletManager.ts` — use ethers.js Wallet instead of Ed25519Keypair
3. Rewrite `index.ts` — remove SuiClient, SEAL key servers
4. Update `WalrusStorage.ts` — keep as-is if using Walrus, or switch to IPFS
5. Update `package.json` — remove @mysten/*, add ethers/viem
6. Delete `move-contract-example/`

### Phase 4: Frontend
**Goal:** Replace Sui wallet with EVM wallet, remove SEAL.

1. Install wagmi, viem, @rainbow-me/rainbowkit
2. Rewrite `providers.tsx` — WagmiProvider + QueryClientProvider + RainbowKitProvider
3. Replace `CyberConnectButton.tsx` with RainbowKit `ConnectButton`
4. Rewrite `ModelRegistry.tsx` — use `useAccount()`, `useReadContract()`, `useWriteContract()`
5. Rewrite `ModelRegister.tsx` — same wagmi hooks
6. Rewrite `useWebSocketChat.ts` — use `useAccount()`, `useSignMessage()`
7. Rewrite `chatbot/page.tsx`, `admin/page.tsx`, `admin/register-model/page.tsx`
8. Rewrite `decryptionService.ts` — AES-256-GCM decryption (no SEAL)
9. Remove @mysten/* from package.json

### Phase 5: Chainlink CRE Integration
**Goal:** Replace Nautilus TEE with CRE workflows for proof generation.

1. Set up `cre-workflows/` directory with CRE SDK
2. Write `finetune-proof.ts` workflow:
   - EVM Log Trigger: listen for `FinetuneRequested` event
   - Read session hashes from contract
   - Compute proof via DON consensus
   - Deliver signed report to `FinetuneProofRegistry.sol`
3. Compile workflow to WASM via CRE CLI
4. Deploy to Chainlink DON (testnet)
5. Delete `nautilus-backend/src/nautilus-server/` (Rust)
6. Delete all Nautilus shell scripts

### Phase 6: Cleanup & Documentation
1. Delete all remaining Nautilus/Move/SEAL artifacts
2. Rename `nautilus-backend/` → `backend/` (or restructure)
3. Update `README.md` with new architecture
4. Update `DEPLOYMENT.md` with EVM deployment + CRE workflow deployment
5. Update `.gitignore`

---

## Risk Assessment

| Risk | Severity | Mitigation |
|------|----------|-----------|
| Chainlink Confidential Compute is in Early Access (2026) | Medium | Use standard AES encryption + on-chain access control as primary. CRE Confidential Compute is optional enhancement. |
| CRE has no storage layer | Low | Use IPFS/Arweave for blob storage, or keep Walrus (chain-agnostic). |
| Loss of threshold decryption (SEAL) | Medium | ECIES per-recipient encryption provides equivalent access control. Vault DON can add threshold encryption later. |
| Move → Solidity contract differences | Low | The contracts are straightforward CRUD + access control. Direct port. |
| Nautilus → CRE proof model change | Medium | CRE uses BFT consensus across DON (stronger than single TEE). Report delivery via KeystoneForwarder is well-documented. |

---

## Dependency Changes Summary

### Remove
```
@mysten/sui, @mysten/sui.js, @mysten/seal, @mysten/dapp-kit
sui-sdk-types, sui-crypto, seal-sdk, fastcrypto (Rust)
nautilus-server (entire Rust crate)
All .move files and Move.toml configs
```

### Add
```
# Frontend
wagmi, viem, @rainbow-me/rainbowkit, @tanstack/react-query (keep)

# Backend + C-S
ethers (or viem), @noble/ciphers (AES-GCM), @noble/curves (ECIES)

# CRE Workflows
@chainlink/cre-sdk

# Smart Contracts
foundry (or hardhat), @openzeppelin/contracts

# Storage (pick one)
ipfs-http-client, @irys/sdk (Arweave), or keep walrus
```

---

## Estimated Scope

- **Solidity contracts**: ~3 contracts, ~400 lines total
- **Backend rewrites**: ~5 service files, ~800 lines
- **C-S rewrites**: ~3 files, ~300 lines
- **Frontend rewrites**: ~10 files, ~500 lines changed
- **CRE workflows**: ~2 workflows, ~200 lines
- **Files deleted**: ~40+ files (Move contracts, Rust server, shell scripts)
- **New dependencies**: ~8 packages added, ~6 removed

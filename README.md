# MilestoneVault

**Grants that release themselves.** Milestone-based grant escrow with verifiable KPIs, built on Arbitrum.

A funder locks a grant split into tranches. Each tranche is bound to a KPI that can be verified on-chain, and anyone can release it the moment the KPI checks out. Tranches whose KPI is never met refund to the funder after the deadline. No multisig babysitting, no spreadsheet accountability — the chain is the source of truth.

Built for **Arbitrum Open House Dubai** (and São Paulo-ready).

## Live demo

- **Dashboard:** https://bayusd.github.io/milestonevault-arbitrum/ (reads live Arbitrum Sepolia state)
- **Demo video (91s):** https://bayusd.github.io/milestonevault-arbitrum/milestonevault-demo.mp4
- **Network:** Arbitrum Sepolia (chain 421614) — testnet demo; `mUSDG` is a mock token with no value

## Contracts (Arbitrum Sepolia)

| Contract | Address |
|---|---|
| MilestoneVault | [`0x704F877130F504A45881cE494777356fEb78d30C`](https://sepolia.arbiscan.io/address/0x704F877130F504A45881cE494777356fEb78d30C) |
| MockUSDG (testnet demo token) | [`0x9B181dC854E9670016ab3443446aa80D4435D6dC`](https://sepolia.arbiscan.io/address/0x9B181dC854E9670016ab3443446aa80D4435D6dC) |
| DemoCounter (KPI target stand-in) | [`0xa67B8428A6C02236c1540a31D49Cc7Ba605945BB`](https://sepolia.arbiscan.io/address/0xa67B8428A6C02236c1540a31D49Cc7Ba605945BB) |

All three contracts are **source-verified (exact match)** on [Sourcify](https://repo.sourcify.dev/421614/0x704F877130F504A45881cE494777356fEb78d30C) — read the exact deployed source there or in `contracts/`.

## KPI types

| Type | Meaning | Trust model |
|---|---|---|
| `TIMELOCK` | Releasable after a timestamp | Trustless |
| `BALANCE` | Beneficiary token balance ≥ target | Trustless (read on-chain) |
| `CONTRACT_CALLS` | Target contract's `count()` ≥ target (e.g. product usage) | Trustless (read on-chain) |
| `ATTESTATION` | Named verifier attests with an evidence hash | Verifier-trusted, evidence anchored on-chain |

## Seeded demo grants (all real transactions — see `deployment.json`)

1. **Open House Builder Grant** — 10,000 mUSDG, 3 tranches (timelock + balance + attestation), **fully released**.
2. **DeFi Liquidity Sprint** — 10,000 mUSDG; tranche 1 released when the product counter hit 25; tranche 2 pending a 10,000 mUSDG liquidity buffer (currently 4,000).
3. **Gaming SDK Grant** — 1,500 mUSDG; milestone missed its deadline and **refunded automatically**.

Every number on the dashboard comes from a live `eth_call`. The 18 seed transactions are listed in `deployment.json` with Arbiscan links.

## How it works

1. **Fund** — funder approves the token and calls `createGrant(beneficiary, token, title, description, milestones[])`. The full amount is escrowed in one transaction.
2. **Prove** — the beneficiary hits the KPI: time passes, a balance threshold is reached, the product counter climbs, or a verifier attests with an evidence hash.
3. **Release** — anyone calls `releaseTranche`; the contract re-checks the KPI on-chain and pays the beneficiary. If the deadline passes with the KPI unmet, `refundTranche` returns the funds to the funder.

## Why Arbitrum

Grant programs run on frequent, small, verifiable state transitions — KPI checks, micro-tranche releases, attestations. On L1 those are uneconomical; on Arbitrum they cost fractions of a cent and settle in seconds, which is what makes always-on milestone accountability practical. The same contracts deploy unchanged to Arbitrum One for mainnet.

## Repo layout

- `contracts/` — `MilestoneVault.sol`, `MockUSDG.sol`, `DemoCounter.sol` (Solidity 0.8.26)
- `scripts/deploy-seed.mjs` — compile + deploy + seed script (ethers v6)
- `deployment.json` — deployed addresses, ABIs, seed transaction hashes, final verified state
- `web/index.html` — the dashboard (single file, ethers v6, live chain reads)

## Run the deploy script

```bash
npm install
# provide a funded Arbitrum Sepolia key via your own wallet file, then:
node scripts/deploy-seed.mjs
```

## Roadmap (milestone-2 KPIs we commit to)

1. Mainnet launch on Arbitrum One (deployed + verified contracts).
2. ≥10 grants created on mainnet through the public UI.
3. ≥100 tranche releases executed on mainnet.
4. ≥3 distinct funder wallets beyond our own.
5. Public docs + maintained open-source repo.

## License

MIT

## Evidence: retrievable & recomputable

ATTESTATION milestones anchor an evidence hash on-chain. So the hash stays
checkable months later, verifiers publish the evidence file
content-addressed (e.g. an IPFS CID), the dashboard hashes the exact fetched
bytes at attest time, and anyone can re-fetch, recompute keccak256 in the
browser, and compare — via the **Verify evidence** panel on each attested
milestone, or a shareable `#ev=` link. Full convention: [EVIDENCE.md](EVIDENCE.md).

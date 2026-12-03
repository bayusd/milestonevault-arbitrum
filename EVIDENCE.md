# Evidence convention — retrievable and recomputable

MilestoneVault's ATTESTATION rung anchors an `evidenceHash` on-chain
(`attest(grantId, milestoneIndex, evidenceHash)` → `MilestoneAttested`).
A hash alone proves nothing months later unless the document behind it can
be retrieved and re-hashed. This convention closes that gap **without any
contract change**. (Raised in issue #1 — thanks @Eras256.)

## The convention

1. **Hash the exact bytes.** `evidenceHash = keccak256(evidenceFileBytes)`.
   The dashboard's Attest flow does this for you: paste a content-addressed
   link and it fetches the file and hashes the fetched bytes — so the bytes
   hashed are provably the bytes published.
2. **Publish content-addressed.** Put the evidence file somewhere its address
   is derived from its content — an IPFS CID (`ipfs://<cid>`) or any
   content-addressed host. The link then cannot silently point at different
   bytes later.
3. **Share the verify link.** The dashboard's *Verify evidence* panel builds
   a shareable link (`#ev=<grantId>:<milestoneIndex>:<uri>`) that opens the
   grant page with the evidence pre-filled. Anyone — funder, beneficiary,
   auditor — can fetch the file, recompute keccak256 in the browser, and
   compare against the on-chain hash. MATCH means these are the exact bytes
   the verifier anchored; MISMATCH means different bytes (or a legacy
   note-hash, below).
4. **Say what you checked.** Include a short note in or alongside the
   evidence file: what was verified, against which criteria, on what date.
   A signed note from the verifier is welcome but optional — the on-chain
   event already names the verifier address.

## Public by default, private when needed

Evidence is public by default: the hash is on-chain for anyone to see, so
publishing the document mostly helps the funder's own later audit. Grants
handling sensitive evidence may keep the document off-chain with the funder
and anchor only its hash — tamper-evidence still holds, retrieval becomes a
matter between the parties.

## Legacy note-hashes

Attestations made before this convention (including the seeded demo grant)
hashed a short text note instead of file bytes. The verify panel reports
MISMATCH for file checks against those — expected, and labelled as such.
New attestations through the dashboard hash fetched file bytes whenever a
fetchable link is provided.

## Tools

Any content-addressed host works. Browser-side recompute helpers such as
Nirium (https://nirium.xyz/verify) fit step 3 well; the dashboard's built-in
panel needs no third party.

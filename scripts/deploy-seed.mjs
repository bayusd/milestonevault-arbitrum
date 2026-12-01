// Compile, deploy and seed MilestoneVault on Arbitrum Sepolia.
// All seed actions are real transactions. Key is loaded from the mode-600
// stripchain wallet file and never printed.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { ethers } from "ethers";

const require = createRequire(import.meta.url);
const solc = require("solc");

const RPCS = [
  "https://arbitrum-sepolia-rpc.publicnode.com",
  "https://sepolia-rollup.arbitrum.io/rpc",
];
const EXPLORER = "https://sepolia.arbiscan.io";

function loadKey() {
  const raw = readFileSync(`${process.env.HOME}/workspace/stripchain/wallet-key.json`, "utf8").trim();
  try {
    const j = JSON.parse(raw);
    const k = j.privateKey || j.key || j.pk || j.private_key;
    if (k) return k.startsWith("0x") ? k : "0x" + k;
  } catch {}
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) return raw.startsWith("0x") ? raw : "0x" + raw;
  throw new Error("unrecognized key file format");
}

function compile() {
  const files = ["MilestoneVault.sol", "MockUSDG.sol", "DemoCounter.sol"];
  const sources = {};
  for (const f of files) sources[f] = { content: readFileSync(new URL(`../contracts/${f}`, import.meta.url), "utf8") };
  const input = {
    language: "Solidity",
    sources,
    settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join("\n"));
  const pick = (file, name) => ({ abi: out.contracts[file][name].abi, bytecode: "0x" + out.contracts[file][name].evm.bytecode.object });
  return {
    vault: pick("MilestoneVault.sol", "MilestoneVault"),
    token: pick("MockUSDG.sol", "MockUSDG"),
    counter: pick("DemoCounter.sol", "DemoCounter"),
  };
}

async function getProvider() {
  for (const url of RPCS) {
    try {
      const p = new ethers.JsonRpcProvider(url, 421614, { staticNetwork: true });
      await p.getBlockNumber();
      console.log("RPC:", url);
      return p;
    } catch (e) {
      console.log("RPC fail:", url, String(e.message || e).slice(0, 80));
    }
  }
  throw new Error("no RPC reachable");
}

const U = (n) => ethers.parseUnits(String(n), 6); // mUSDG 6dp
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const provider = await getProvider();
  const wallet = new ethers.Wallet(loadKey(), provider);
  console.log("Deployer:", wallet.address);
  const bal = await provider.getBalance(wallet.address);
  console.log("Balance:", ethers.formatEther(bal), "ETH (Arbitrum Sepolia)");
  if (bal === 0n) throw new Error("deployer has 0 ETH on Arbitrum Sepolia");

  const art = compile();
  console.log("Compiled OK");

  const txs = [];
  const track = async (label, txPromise) => {
    const tx = await txPromise;
    const rc = await tx.wait();
    txs.push({ label, hash: tx.hash, block: rc.blockNumber, url: `${EXPLORER}/tx/${tx.hash}` });
    console.log(`  ${label}: ${tx.hash} (block ${rc.blockNumber})`);
    return rc;
  };
  const deploy = async (label, a, args = []) => {
    const f = new ethers.ContractFactory(a.abi, a.bytecode, wallet);
    const c = await f.deploy(...args);
    const rc = await c.deploymentTransaction().wait();
    const addr = await c.getAddress();
    txs.push({ label, hash: c.deploymentTransaction().hash, block: rc.blockNumber, url: `${EXPLORER}/tx/${c.deploymentTransaction().hash}` });
    console.log(`  ${label}: ${addr}`);
    return c;
  };

  const token = await deploy("deploy MockUSDG", art.token);
  const counter = await deploy("deploy DemoCounter", art.counter);
  const vault = await deploy("deploy MilestoneVault", art.vault);
  const tokenAddr = await token.getAddress();
  const counterAddr = await counter.getAddress();
  const vaultAddr = await vault.getAddress();

  // Beneficiaries (addresses only needed; keys saved locally mode 600 for demo completeness)
  const bens = [ethers.Wallet.createRandom(), ethers.Wallet.createRandom(), ethers.Wallet.createRandom()];
  writeFileSync(new URL("../.demo-beneficiaries.json", import.meta.url), JSON.stringify(bens.map((b) => ({ address: b.address, privateKey: b.privateKey })), null, 2), { mode: 0o600 });
  const [B1, B2, B3] = bens.map((b) => b.address);
  console.log("Beneficiaries:", B1, B2, B3);

  await track("mint 100k mUSDG to funder", token.mint(wallet.address, U(100000)));
  await track("approve vault", token.approve(vaultAddr, U(100000)));

  const now = Math.floor(Date.now() / 1000);
  const DAY = 86400;

  // Grant 0 — fully completed (timelock + balance + attestation)
  await track("mint 500 mUSDG to B1 (balance KPI)", token.mint(B1, U(500)));
  await track("create Grant 0", vault.createGrant(B1, tokenAddr, "Open House Builder Grant",
    "Seed grant for a solo builder shipping an Arbitrum consumer app. Three tranches: kickoff, treasury buffer, mainnet launch.",
    [
      { amount: U(2000), kpiType: 0, target: now, kpiContract: ethers.ZeroAddress, verifier: ethers.ZeroAddress, deadline: now + 30 * DAY, label: "Kickoff tranche" },
      { amount: U(3000), kpiType: 1, target: U(500), kpiContract: tokenAddr, verifier: ethers.ZeroAddress, deadline: now + 30 * DAY, label: "Treasury buffer >= 500 mUSDG" },
      { amount: U(5000), kpiType: 3, target: 0, kpiContract: ethers.ZeroAddress, verifier: wallet.address, deadline: now + 30 * DAY, label: "Mainnet launch + public docs" },
    ]));
  await track("release G0 M0 (timelock)", vault.releaseTranche(0, 0));
  await track("release G0 M1 (balance KPI)", vault.releaseTranche(0, 1));
  const evidence = ethers.keccak256(ethers.toUtf8Bytes("https://github.com/bayusd/milestonevault-arbitrum"));
  await track("attest G0 M2", vault.attest(0, 2, evidence));
  await track("release G0 M2 (attestation)", vault.releaseTranche(0, 2));

  // Grant 1 — in progress (contract-calls KPI met + released; balance KPI pending)
  await track("create Grant 1", vault.createGrant(B2, tokenAddr, "DeFi Liquidity Sprint",
    "Growth grant for a DeFi mini-app: first tranche pays on 25 real product actions, second on a 10,000 mUSDG liquidity buffer.",
    [
      { amount: U(4000), kpiType: 2, target: 25, kpiContract: counterAddr, verifier: ethers.ZeroAddress, deadline: now + 30 * DAY, label: "25 product actions" },
      { amount: U(6000), kpiType: 1, target: U(10000), kpiContract: tokenAddr, verifier: ethers.ZeroAddress, deadline: now + 30 * DAY, label: "Liquidity buffer >= 10,000 mUSDG" },
    ]));
  await track("counter increment x1", counter.increment());
  await track("counter increment x1", counter.increment());
  await track("counter incrementBy 23", counter.incrementBy(23));
  await track("release G1 M0 (calls KPI)", vault.releaseTranche(1, 0));

  // Grant 2 — expired tranche refunded
  const shortDeadline = now + 60;
  await track("create Grant 2", vault.createGrant(B3, tokenAddr, "Gaming SDK Grant",
    "Grant for a gaming SDK milestone that was not delivered in time; the tranche refunds to the funder automatically after the deadline.",
    [
      { amount: U(1500), kpiType: 0, target: now + 365 * DAY, kpiContract: ethers.ZeroAddress, verifier: ethers.ZeroAddress, deadline: shortDeadline, label: "SDK v1 shipped (missed)" },
    ]));
  console.log("Waiting for Grant 2 deadline to pass...");
  while (Math.floor(Date.now() / 1000) <= shortDeadline) await sleep(5000);
  await track("refund G2 M0 (expired)", vault.refundTranche(2, 0));

  // Verify final state
  const state = [];
  for (let gi = 0; gi < 3; gi++) {
    const g = await vault.getGrant(gi);
    const ms = [];
    for (let mi = 0; mi < Number(g.milestones); mi++) {
      const m = await vault.getMilestone(gi, mi);
      ms.push({ label: m.label, kpiType: Number(m.kpiType), amount: ethers.formatUnits(m.amount, 6), released: m.released, refunded: m.refunded, kpiMet: await vault.checkKpi(gi, mi) });
    }
    state.push({ id: gi, title: g.title, funder: g.funder, beneficiary: g.beneficiary, funded: ethers.formatUnits(g.totalFunded, 6), released: ethers.formatUnits(g.totalReleased, 6), refunded: ethers.formatUnits(g.totalRefunded, 6), milestones: ms });
  }
  console.log(JSON.stringify(state, null, 2));

  const deployment = {
    network: "Arbitrum Sepolia (421614)",
    explorer: EXPLORER,
    deployedAt: new Date().toISOString(),
    deployer: wallet.address,
    contracts: { MilestoneVault: vaultAddr, MockUSDG: tokenAddr, DemoCounter: counterAddr },
    beneficiaries: { B1, B2, B3 },
    abis: { MilestoneVault: art.vault.abi, MockUSDG: art.token.abi, DemoCounter: art.counter.abi },
    txs,
    state,
  };
  writeFileSync(new URL("../deployment.json", import.meta.url), JSON.stringify(deployment, null, 2));
  console.log("Wrote deployment.json —", txs.length, "transactions");
}

main().catch((e) => { console.error("FAILED:", e.message || e); process.exit(1); });

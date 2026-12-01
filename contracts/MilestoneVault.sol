// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title MilestoneVault — milestone-based grant escrow for Arbitrum
/// @notice A funder locks a grant split into tranches. Each tranche is bound to a
///         verifiable KPI and can be released by anyone once the KPI checks out
///         on-chain. Expired tranches whose KPI was never met refund to the funder.
///         KPI types:
///           0 TIMELOCK       — releasable after `target` (unix timestamp)
///           1 BALANCE        — beneficiary balance of `kpiContract` token >= target
///           2 CONTRACT_CALLS — ICounter(kpiContract).count() >= target
///           3 ATTESTATION    — `verifier` attests completion with an evidence hash
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface ICounter {
    function count() external view returns (uint256);
}

contract MilestoneVault {
    uint8 public constant KPI_TIMELOCK = 0;
    uint8 public constant KPI_BALANCE = 1;
    uint8 public constant KPI_CONTRACT_CALLS = 2;
    uint8 public constant KPI_ATTESTATION = 3;

    struct Milestone {
        uint256 amount;
        uint8 kpiType;
        uint256 target;
        address kpiContract; // token (BALANCE) or counter contract (CONTRACT_CALLS)
        address verifier;    // ATTESTATION only
        uint256 deadline;
        bool attested;
        bool released;
        bool refunded;
        bytes32 evidenceHash;
        string label;
    }

    struct Grant {
        address funder;
        address beneficiary;
        address token;
        uint256 totalFunded;
        uint256 totalReleased;
        uint256 totalRefunded;
        string title;
        string description;
        Milestone[] milestones;
    }

    Grant[] public grants;

    event GrantCreated(uint256 indexed grantId, address indexed funder, address indexed beneficiary, address token, uint256 totalFunded, string title);
    event MilestoneAttested(uint256 indexed grantId, uint256 milestoneIndex, address verifier, bytes32 evidenceHash);
    event TrancheReleased(uint256 indexed grantId, uint256 milestoneIndex, address beneficiary, uint256 amount);
    event TrancheRefunded(uint256 indexed grantId, uint256 milestoneIndex, address funder, uint256 amount);

    error InvalidMilestone();
    error NotVerifier();
    error KpiNotMet();
    error AlreadySettled();
    error DeadlineNotPassed();
    error TransferFailed();

    struct MilestoneInput {
        uint256 amount;
        uint8 kpiType;
        uint256 target;
        address kpiContract;
        address verifier;
        uint256 deadline;
        string label;
    }

    /// @notice Create and fully fund a grant in one call. Funder must approve `token` first.
    function createGrant(
        address beneficiary,
        address token,
        string calldata title,
        string calldata description,
        MilestoneInput[] calldata inputs
    ) external returns (uint256 grantId) {
        require(beneficiary != address(0) && token != address(0), "zero address");
        require(inputs.length > 0 && inputs.length <= 20, "milestone count");

        uint256 total = 0;
        for (uint256 i = 0; i < inputs.length; i++) {
            if (inputs[i].amount == 0 || inputs[i].kpiType > KPI_ATTESTATION) revert InvalidMilestone();
            if (inputs[i].kpiType == KPI_ATTESTATION && inputs[i].verifier == address(0)) revert InvalidMilestone();
            if ((inputs[i].kpiType == KPI_BALANCE || inputs[i].kpiType == KPI_CONTRACT_CALLS) && inputs[i].kpiContract == address(0)) revert InvalidMilestone();
            total += inputs[i].amount;
        }

        if (!IERC20(token).transferFrom(msg.sender, address(this), total)) revert TransferFailed();

        grantId = grants.length;
        Grant storage g = grants.push();
        g.funder = msg.sender;
        g.beneficiary = beneficiary;
        g.token = token;
        g.totalFunded = total;
        g.title = title;
        g.description = description;

        for (uint256 i = 0; i < inputs.length; i++) {
            g.milestones.push(Milestone({
                amount: inputs[i].amount,
                kpiType: inputs[i].kpiType,
                target: inputs[i].target,
                kpiContract: inputs[i].kpiContract,
                verifier: inputs[i].verifier,
                deadline: inputs[i].deadline,
                attested: false,
                released: false,
                refunded: false,
                evidenceHash: bytes32(0),
                label: inputs[i].label
            }));
        }

        emit GrantCreated(grantId, msg.sender, beneficiary, token, total, title);
    }

    /// @notice Verifier attests an ATTESTATION milestone, anchoring an evidence hash.
    function attest(uint256 grantId, uint256 milestoneIndex, bytes32 evidenceHash) external {
        Milestone storage m = grants[grantId].milestones[milestoneIndex];
        if (m.kpiType != KPI_ATTESTATION || msg.sender != m.verifier) revert NotVerifier();
        if (m.released || m.refunded) revert AlreadySettled();
        m.attested = true;
        m.evidenceHash = evidenceHash;
        emit MilestoneAttested(grantId, milestoneIndex, msg.sender, evidenceHash);
    }

    /// @notice Live KPI check for a milestone.
    function checkKpi(uint256 grantId, uint256 milestoneIndex) public view returns (bool) {
        Grant storage g = grants[grantId];
        Milestone storage m = g.milestones[milestoneIndex];
        if (m.kpiType == KPI_TIMELOCK) return block.timestamp >= m.target;
        if (m.kpiType == KPI_BALANCE) return IERC20(m.kpiContract).balanceOf(g.beneficiary) >= m.target;
        if (m.kpiType == KPI_CONTRACT_CALLS) {
            try ICounter(m.kpiContract).count() returns (uint256 c) {
                return c >= m.target;
            } catch {
                return false;
            }
        }
        return m.attested; // ATTESTATION
    }

    /// @notice Release a tranche to the beneficiary once its KPI verifies. Anyone may call.
    function releaseTranche(uint256 grantId, uint256 milestoneIndex) external {
        Grant storage g = grants[grantId];
        Milestone storage m = g.milestones[milestoneIndex];
        if (m.released || m.refunded) revert AlreadySettled();
        if (!checkKpi(grantId, milestoneIndex)) revert KpiNotMet();
        m.released = true;
        g.totalReleased += m.amount;
        if (!IERC20(g.token).transfer(g.beneficiary, m.amount)) revert TransferFailed();
        emit TrancheReleased(grantId, milestoneIndex, g.beneficiary, m.amount);
    }

    /// @notice Refund a tranche to the funder after its deadline if the KPI was never met.
    function refundTranche(uint256 grantId, uint256 milestoneIndex) external {
        Grant storage g = grants[grantId];
        Milestone storage m = g.milestones[milestoneIndex];
        if (m.released || m.refunded) revert AlreadySettled();
        if (block.timestamp <= m.deadline) revert DeadlineNotPassed();
        if (checkKpi(grantId, milestoneIndex)) revert KpiNotMet(); // KPI met: must release, not refund
        m.refunded = true;
        g.totalRefunded += m.amount;
        if (!IERC20(g.token).transfer(g.funder, m.amount)) revert TransferFailed();
        emit TrancheRefunded(grantId, milestoneIndex, g.funder, m.amount);
    }

    // ---- views for the dashboard ----
    function grantCount() external view returns (uint256) {
        return grants.length;
    }

    function milestoneCount(uint256 grantId) external view returns (uint256) {
        return grants[grantId].milestones.length;
    }

    function getGrant(uint256 grantId) external view returns (
        address funder, address beneficiary, address token,
        uint256 totalFunded, uint256 totalReleased, uint256 totalRefunded,
        string memory title, string memory description, uint256 milestones
    ) {
        Grant storage g = grants[grantId];
        return (g.funder, g.beneficiary, g.token, g.totalFunded, g.totalReleased, g.totalRefunded, g.title, g.description, g.milestones.length);
    }

    function getMilestone(uint256 grantId, uint256 milestoneIndex) external view returns (
        uint256 amount, uint8 kpiType, uint256 target, address kpiContract, address verifier,
        uint256 deadline, bool attested, bool released, bool refunded, bytes32 evidenceHash, string memory label
    ) {
        Milestone storage m = grants[grantId].milestones[milestoneIndex];
        return (m.amount, m.kpiType, m.target, m.kpiContract, m.verifier, m.deadline, m.attested, m.released, m.refunded, m.evidenceHash, m.label);
    }
}

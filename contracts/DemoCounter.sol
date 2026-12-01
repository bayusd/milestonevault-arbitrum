// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title DemoCounter — stand-in for a grantee product's usage counter
/// @notice In production this would be the grantee's own product contract
///         (e.g. a DEX counting swaps, a game counting matches). MilestoneVault's
///         CONTRACT_CALLS KPI reads count() trustlessly.
contract DemoCounter {
    uint256 public count;
    event Incremented(address indexed by, uint256 newCount);

    function increment() external {
        count += 1;
        emit Incremented(msg.sender, count);
    }

    function incrementBy(uint256 n) external {
        require(n > 0 && n <= 1000, "range");
        count += n;
        emit Incremented(msg.sender, count);
    }
}

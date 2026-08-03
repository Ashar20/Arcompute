// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title ArcomputeTreasury
/// @notice Conditional USDC settlement for autonomous AI data procurement on Arc.
/// @dev Walrus stores encrypted payloads; this contract stores commitments and settles USDC.
contract ArcomputeTreasury is Ownable {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Funded,
        Delivered,
        Settled,
        Refunded
    }

    struct Procurement {
        address buyer;
        address provider;
        uint96 amount;
        uint64 deadline;
        bytes32 requestHash;
        bytes32 walrusBlobHash;
        bytes32 resultProofHash;
        Status status;
    }

    IERC20 public immutable usdc;
    address public immutable deliveryVerifier;
    address public feeRecipient;
    uint16 public feeBps;
    uint256 public nextProcurementId;
    mapping(uint256 => Procurement) private _procurements;

    event ProcurementFunded(
        uint256 indexed procurementId,
        address indexed buyer,
        address indexed provider,
        uint256 amount,
        bytes32 requestHash,
        uint64 deadline
    );
    event DeliverySubmitted(
        uint256 indexed procurementId, bytes32 indexed walrusBlobHash, bytes32 indexed resultProofHash
    );
    event PaymentSettled(uint256 indexed procurementId, uint256 providerAmount, uint256 protocolFee);
    event ProcurementRefunded(uint256 indexed procurementId, uint256 amount);
    event FeeConfigurationUpdated(address indexed recipient, uint16 feeBps);

    error InvalidParameters();
    error InvalidStatus(Status expected, Status actual);
    error Unauthorized();
    error DeadlineNotReached();
    error DeadlinePassed();

    constructor(
        address usdcAddress,
        address initialOwner,
        address initialFeeRecipient,
        address initialDeliveryVerifier,
        uint16 initialFeeBps
    )
        Ownable(initialOwner)
    {
        if (
            usdcAddress == address(0) || initialOwner == address(0) || initialFeeRecipient == address(0)
                || initialDeliveryVerifier == address(0)
        ) {
            revert InvalidParameters();
        }
        if (initialFeeBps > 1_000) revert InvalidParameters();
        usdc = IERC20(usdcAddress);
        deliveryVerifier = initialDeliveryVerifier;
        feeRecipient = initialFeeRecipient;
        feeBps = initialFeeBps;
    }

    /// @notice Escrow USDC for a provider to deliver the requested Walrus asset.
    function fundProcurement(address provider, uint96 amount, bytes32 requestHash, uint64 deadline)
        external
        returns (uint256 procurementId)
    {
        if (provider == address(0) || amount == 0 || requestHash == bytes32(0) || deadline <= block.timestamp) {
            revert InvalidParameters();
        }

        procurementId = nextProcurementId++;
        _procurements[procurementId] = Procurement({
            buyer: msg.sender,
            provider: provider,
            amount: amount,
            deadline: deadline,
            requestHash: requestHash,
            walrusBlobHash: bytes32(0),
            resultProofHash: bytes32(0),
            status: Status.Funded
        });

        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit ProcurementFunded(procurementId, msg.sender, provider, amount, requestHash, deadline);
    }

    /// @notice Provider commits the encrypted Walrus blob and a verifiable result hash.
    function submitDelivery(uint256 procurementId, bytes32 walrusBlobHash, bytes32 resultProofHash) external {
        Procurement storage procurement = _procurements[procurementId];
        if (procurement.status != Status.Funded) revert InvalidStatus(Status.Funded, procurement.status);
        if (msg.sender != deliveryVerifier) revert Unauthorized();
        if (block.timestamp > procurement.deadline) revert DeadlinePassed();
        if (walrusBlobHash == bytes32(0) || resultProofHash == bytes32(0)) revert InvalidParameters();

        procurement.walrusBlobHash = walrusBlobHash;
        procurement.resultProofHash = resultProofHash;
        procurement.status = Status.Delivered;
        emit DeliverySubmitted(procurementId, walrusBlobHash, resultProofHash);
    }

    /// @notice Buyer/agent accepts the verified delivery and atomically settles USDC.
    function settle(uint256 procurementId) external {
        Procurement storage procurement = _procurements[procurementId];
        if (procurement.status != Status.Delivered) revert InvalidStatus(Status.Delivered, procurement.status);
        if (msg.sender != procurement.buyer) revert Unauthorized();

        procurement.status = Status.Settled;
        uint256 fee = uint256(procurement.amount) * feeBps / 10_000;
        uint256 providerAmount = uint256(procurement.amount) - fee;
        usdc.safeTransfer(procurement.provider, providerAmount);
        if (fee != 0) usdc.safeTransfer(feeRecipient, fee);
        emit PaymentSettled(procurementId, providerAmount, fee);
    }

    /// @notice Buyer recovers funds if the provider misses the delivery deadline.
    function refundExpired(uint256 procurementId) external {
        Procurement storage procurement = _procurements[procurementId];
        if (procurement.status != Status.Funded) revert InvalidStatus(Status.Funded, procurement.status);
        if (msg.sender != procurement.buyer) revert Unauthorized();
        if (block.timestamp <= procurement.deadline) revert DeadlineNotReached();

        procurement.status = Status.Refunded;
        usdc.safeTransfer(procurement.buyer, procurement.amount);
        emit ProcurementRefunded(procurementId, procurement.amount);
    }

    function setFeeConfiguration(address recipient, uint16 newFeeBps) external onlyOwner {
        if (recipient == address(0) || newFeeBps > 1_000) revert InvalidParameters();
        feeRecipient = recipient;
        feeBps = newFeeBps;
        emit FeeConfigurationUpdated(recipient, newFeeBps);
    }

    function getProcurement(uint256 procurementId) external view returns (Procurement memory) {
        return _procurements[procurementId];
    }
}

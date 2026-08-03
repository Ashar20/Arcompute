import { ethers } from 'ethers';
import { CircleWalletService } from './CircleWalletService';

const USDC_ABI = ['function approve(address spender,uint256 amount) returns (bool)'];
const TREASURY_ABI = [
  'function fundProcurement(address provider,uint96 amount,bytes32 requestHash,uint64 deadline) returns (uint256)',
  'function settle(uint256 procurementId)',
  'function refundExpired(uint256 procurementId)',
];

export class ProcurementService {
  private readonly usdcInterface = new ethers.Interface(USDC_ABI);
  private readonly treasuryInterface = new ethers.Interface(TREASURY_ABI);

  constructor(
    private readonly circle: CircleWalletService,
    private readonly usdcAddress: string,
    private readonly treasuryAddress: string
  ) {}

  async fund(input: {
    walletId: string;
    provider: string;
    amountUsdc: string;
    requestHash: string;
    deadline: number;
  }) {
    const amount = ethers.parseUnits(input.amountUsdc, 6);
    const approveData = this.usdcInterface.encodeFunctionData('approve', [this.treasuryAddress, amount]) as `0x${string}`;
    const fundData = this.treasuryInterface.encodeFunctionData('fundProcurement', [
      input.provider,
      amount,
      input.requestHash,
      input.deadline,
    ]) as `0x${string}`;

    const approval = await this.circle.executeContract(
      input.walletId,
      this.usdcAddress,
      approveData,
      `arcompute-approve-${input.requestHash.slice(2, 12)}`
    );
    const funding = await this.circle.executeContract(
      input.walletId,
      this.treasuryAddress,
      fundData,
      `arcompute-fund-${input.requestHash.slice(2, 12)}`
    );
    return { approval, funding, amountAtomic: amount.toString() };
  }

  async settle(walletId: string, procurementId: string) {
    const callData = this.treasuryInterface.encodeFunctionData('settle', [procurementId]) as `0x${string}`;
    return this.circle.executeContract(walletId, this.treasuryAddress, callData, `arcompute-settle-${procurementId}`);
  }

  async refund(walletId: string, procurementId: string) {
    const callData = this.treasuryInterface.encodeFunctionData('refundExpired', [procurementId]) as `0x${string}`;
    return this.circle.executeContract(walletId, this.treasuryAddress, callData, `arcompute-refund-${procurementId}`);
  }
}

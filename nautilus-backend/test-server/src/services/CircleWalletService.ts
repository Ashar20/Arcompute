import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets';

export class CircleWalletService {
  private readonly client;

  constructor(apiKey: string, entitySecret: string) {
    this.client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret });
  }

  async createAgentWallet(name: string) {
    const walletSet = await this.client.createWalletSet({ name: `${name} Treasury` });
    const walletSetId = walletSet.data?.walletSet?.id;
    if (!walletSetId) throw new Error('Circle did not return a wallet set ID');

    const wallets = await this.client.createWallets({
      accountType: 'EOA',
      blockchains: ['ARC-TESTNET'],
      count: 1,
      walletSetId,
      metadata: [{ name }],
    });
    const wallet = wallets.data?.wallets?.[0];
    if (!wallet) throw new Error('Circle did not return an Arc wallet');
    return { walletSetId, wallet };
  }

  async getWallet(walletId: string) {
    const response = await this.client.getWallet({ id: walletId });
    const wallet = response.data?.wallet;
    if (!wallet) throw new Error('Circle wallet not found');
    return wallet;
  }

  async executeContract(walletId: string, contractAddress: string, callData: `0x${string}`, reference: string) {
    const response = await this.client.createContractExecutionTransaction({
      walletId,
      contractAddress,
      callData,
      refId: reference,
      fee: { type: 'level', config: { feeLevel: 'MEDIUM' } },
    });
    return response.data;
  }

  async transferUsdc(walletId: string, tokenId: string, destinationAddress: string, amount: string) {
    const response = await this.client.createTransaction({
      walletId,
      tokenId,
      destinationAddress,
      amount: [amount],
      fee: { type: 'level', config: { feeLevel: 'MEDIUM' } },
    });
    return response.data;
  }
}

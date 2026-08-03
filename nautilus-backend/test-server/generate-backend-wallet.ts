import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';

const wallet = ethers.Wallet.createRandom();
const walletData = {
  address: wallet.address,
  privateKey: wallet.privateKey,
  publicKey: wallet.publicKey,
};

const walletsDir = path.join(__dirname, 'wallets');
if (!fs.existsSync(walletsDir)) {
  fs.mkdirSync(walletsDir, { recursive: true });
}

fs.writeFileSync(
  path.join(walletsDir, 'backend.json'),
  JSON.stringify(walletData, null, 2)
);

console.log(`Backend wallet generated: ${wallet.address}`);

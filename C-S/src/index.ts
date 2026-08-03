import { WebSocketServer } from './services/WebSocketServer';
import { SessionManager } from './services/SessionManager';
import { WalletManager } from './services/WalletManager';
import { EncryptionService } from './services/EncryptionService';
import { WalrusStorage } from './services/WalrusStorage';
import { SessionConfig } from './types/session.types';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Load environment variables
dotenv.config();

const config: SessionConfig = {
    port: parseInt(process.env.PORT || '8080', 10),
    jsonDir: path.join(process.cwd(), 'json'),
    heartbeatInterval: 30000, // 30 seconds
    sessionTimeout: 300000    // 5 minutes
};

const backendUrl = process.env.BACKEND_URL || 'http://localhost:3001';

async function main() {
    try {
        console.log('Starting EVM + AES-256-GCM WebSocket server...');
        console.log(`Configuration:`, config);

        // Initialize Wallet Manager
        console.log('\nInitializing wallets...');
        const walletManager = new WalletManager(path.join(process.cwd(), 'wallets'));

        // Generate or load wallets for User A and User B
        const userA = await walletManager.getOrCreateWallet('userA');
        const userB = await walletManager.getOrCreateWallet('userB');

        console.log(`User A: ${userA.address}`);
        console.log(`User B: ${userB.address}`);

        const allowedWallets = [userA.address, userB.address];

        // Initialize AES-256-GCM encryption service (no external dependencies)
        console.log('\nInitializing AES-256-GCM encryption...');
        const encryptionService = new EncryptionService();
        console.log('Encryption service initialized');

        // Initialize Walrus storage
        console.log('\nInitializing Walrus storage...');
        const walrusPublisherUrl = process.env.WALRUS_PUBLISHER_URL || 'http://walrus-publisher-testnet.cetus.zone:9001';
        const walrusAggregatorUrl = process.env.WALRUS_AGGREGATOR_URL || 'https://walrus-aggregator-testnet.cetus.zone';

        const walrusStorage = new WalrusStorage(
            encryptionService,
            {
                publisherUrl: walrusPublisherUrl,
                aggregatorUrl: walrusAggregatorUrl,
                epochs: 5
            },
            path.join(process.cwd(), 'walrus-index.json')
        );
        console.log('Walrus storage initialized');

        // Initialize session manager
        const sessionManager = new SessionManager(
            walrusStorage,
            config.heartbeatInterval,
            config.sessionTimeout,
            backendUrl
        );
        console.log('Session manager initialized');
        console.log(`Backend URL configured: ${backendUrl}`);

        // Initialize WebSocket server
        const wsServer = new WebSocketServer(config.port, sessionManager, walletManager, allowedWallets);
        console.log(`WebSocket server started on port ${config.port}`);

        console.log('\n=== Server Ready ===');
        console.log('Allowed wallets:');
        console.log(`  - User A: ${userA.address}`);
        console.log(`  - User B: ${userB.address}`);

        // Graceful shutdown
        process.on('SIGINT', async () => {
            console.log('\nShutting down gracefully...');

            // Close all active sessions
            const activeSessions = sessionManager.getAllActiveSessions();
            for (const sessionId of activeSessions) {
                await sessionManager.closeSession(sessionId, 'Server shutdown');
            }

            // Close WebSocket server
            await wsServer.close();
            console.log('Server shut down complete');
            process.exit(0);
        });

        process.on('SIGTERM', async () => {
            console.log('\nShutting down gracefully...');

            const activeSessions = sessionManager.getAllActiveSessions();
            for (const sessionId of activeSessions) {
                await sessionManager.closeSession(sessionId, 'Server shutdown');
            }

            await wsServer.close();
            console.log('Server shut down complete');
            process.exit(0);
        });

    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
}

main();

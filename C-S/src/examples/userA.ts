import WebSocket from 'ws';
import * as readline from 'readline';
import { WalletManager } from '../services/WalletManager';
import * as path from 'path';

/**
 * User A - Session Creator with UUID-ModelID format
 *
 * Usage: npx ts-node src/examples/userA.ts [modelId]
 *
 * The session ID is automatically generated in the format: {uuid}-{modelId}
 * Example: 550e8400-e29b-41d4-a716-446655440000-b88fbef8-906f-4d93-b846-4507e7f74a2c
 *
 * When a session is created with this format, the server automatically:
 * 1. Extracts the modelId from the session name
 * 2. Fetches deployment info for the model
 * 3. Spawns an inference handler subprocess if the model is deployed
 */

const WS_URL = process.env.WS_URL || 'ws://localhost:8080';
const MODEL_ID = process.argv[2] || 'b88fbef8-906f-4d93-b846-4507e7f74a2c'; // Default model ID
const SESSION_ID = `${crypto.randomUUID()}-${MODEL_ID}`;

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function question(prompt: string): Promise<string> {
    return new Promise((resolve) => {
        rl.question(prompt, resolve);
    });
}

async function main() {
    console.log('=== User A - Session Creator ===');
    console.log(`Connecting to ${WS_URL}...`);
    console.log(`Model ID: ${MODEL_ID}`);
    console.log(`Session ID: ${SESSION_ID} (format: {uuid}-{modelId})\n`);
    
    // Load User A wallet
    const walletManager = new WalletManager(path.join(process.cwd(), 'wallets'));
    const wallet = await walletManager.loadWallet('userA');
    
    if (!wallet) {
        console.error('User A wallet not found. Please run the server first to generate wallets.');
        process.exit(1);
    }
    
    console.log(`Wallet Address: ${wallet.address}\n`);
    
    const ws = new WebSocket(WS_URL);
    let sessionId: string | null = null;
    let sessionConfirmed = false;
    let authenticated = false;
    let pendingChallenge: string | null = null;

    ws.on('open', () => {
        console.log('Connected to server, waiting for authentication challenge...\n');
    });

    ws.on('message', async (data: Buffer) => {
        try {
            const message = JSON.parse(data.toString());
            
            // Handle authentication challenge
            if (message.type === 'challenge' && message.challenge) {
                console.log('Received authentication challenge, signing...');
                pendingChallenge = message.challenge;
                
                // Sign the challenge
                const signature = await walletManager.signMessage(wallet, message.challenge);
                
                // Send authentication response
                ws.send(JSON.stringify({
                    type: 'authenticate',
                    walletAddress: wallet.address,
                    signature
                }));
                console.log('Authentication sent\n');
                return;
            }
            
            if (message.type === 'system') {
                console.log(`\n[SYSTEM] ${message.content}`);
                
                // Check if authenticated
                if (message.content.includes('Authenticated')) {
                    authenticated = true;
                    console.log('✓ Authentication successful!\n');
                    
                    // Now create the session
                    const createSessionMessage = {
                        type: 'create_session' as const,
                        sessionId: SESSION_ID
                    };
                    ws.send(JSON.stringify(createSessionMessage));
                    console.log(`Creating session: ${SESSION_ID}...`);
                }
                
                if (message.content.includes('Session created')) {
                    sessionId = message.sessionId || SESSION_ID;
                    console.log(`Session ID confirmed: ${sessionId}\n`);
                }
                
                if (message.content.includes('Session active') || message.content.includes('Both clients connected')) {
                    sessionConfirmed = true;
                    console.log('\n✅ Session is active! Both clients connected.');
                    console.log('You can now send messages. Type your message and press Enter.\n');
                    await startMessageInput();
                }
            } else if (message.type === 'message') {
                console.log(`\n[User B] ${message.content}`);
                console.log(''); // Empty line for readability
                if (sessionConfirmed) {
                    await startMessageInput();
                }
            }
        } catch (error) {
            console.error('Error parsing message:', error);
        }
    });

    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });

    ws.on('close', (code, reason) => {
        console.log(`\nConnection closed: ${code} - ${reason.toString()}`);
        rl.close();
        process.exit(0);
    });

    async function startMessageInput() {
        try {
            const input = await question('You: ');
            
            if (input.trim().toLowerCase() === 'close') {
                console.log('Closing session...');
                const closeMessage = {
                    type: 'close' as const,
                    sessionId: sessionId
                };
                ws.send(JSON.stringify(closeMessage));
                setTimeout(() => {
                    ws.close();
                    rl.close();
                    process.exit(0);
                }, 1000);
                return;
            }

            if (sessionId && input.trim()) {
                const message = {
                    type: 'message' as const,
                    sessionId: sessionId,
                    content: input.trim(),
                    timestamp: new Date().toISOString()
                };
                ws.send(JSON.stringify(message));
            }
        } catch (error) {
            console.error('Error reading input:', error);
        }
    }
}

main().catch(console.error);


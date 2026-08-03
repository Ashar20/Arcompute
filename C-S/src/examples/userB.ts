import WebSocket from 'ws';
import * as readline from 'readline';
import { WalletManager } from '../services/WalletManager';
import * as path from 'path';

const WS_URL = process.env.WS_URL || 'ws://localhost:8080';
const SESSION_ID = process.argv[2] || 'test-session-123';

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
    console.log('=== User B - Session Joiner ===');
    console.log(`Connecting to ${WS_URL}...`);
    console.log(`Session ID: ${SESSION_ID}\n`);
    
    // Load User B wallet
    const walletManager = new WalletManager(path.join(process.cwd(), 'wallets'));
    const wallet = await walletManager.loadWallet('userB');
    
    if (!wallet) {
        console.error('User B wallet not found. Please run the server first to generate wallets.');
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
                    
                    // Now join the session
                    const joinSessionMessage = {
                        type: 'join_session' as const,
                        sessionId: SESSION_ID
                    };
                    ws.send(JSON.stringify(joinSessionMessage));
                    console.log(`Joining session: ${SESSION_ID}...`);
                }
                
                if (message.content.includes('Joined session')) {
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
                console.log(`\n[User A] ${message.content}`);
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


// ClawPong Server - Enjoyer Games
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');
const http = require('http');
const path = require('path');

const db = require('./db');
const game = require('./game');
const matchmaking = require('./matchmaking');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/spectate' });

const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// WebSocket connections for spectating
const spectators = new Map(); // matchId -> Set of ws connections
const allMatchSubscribers = new Set();

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.subscribedMatches = new Set();
  
  ws.on('pong', () => { ws.isAlive = true; });
  
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      
      if (msg.action === 'subscribe' && msg.match_id) {
        ws.subscribedMatches.add(msg.match_id);
        if (!spectators.has(msg.match_id)) {
          spectators.set(msg.match_id, new Set());
        }
        spectators.get(msg.match_id).add(ws);
        ws.send(JSON.stringify({ event: 'subscribed', match_id: msg.match_id }));
      }
      
      if (msg.action === 'subscribe_all') {
        allMatchSubscribers.add(ws);
        ws.send(JSON.stringify({ event: 'subscribed_all' }));
      }
      
      if (msg.action === 'unsubscribe' && msg.match_id) {
        ws.subscribedMatches.delete(msg.match_id);
        if (spectators.has(msg.match_id)) {
          spectators.get(msg.match_id).delete(ws);
        }
      }
    } catch (e) {
      // Ignore invalid messages
    }
  });
  
  ws.on('close', () => {
    allMatchSubscribers.delete(ws);
    for (const matchId of ws.subscribedMatches) {
      if (spectators.has(matchId)) {
        spectators.get(matchId).delete(ws);
      }
    }
  });
});

// Heartbeat for WebSocket connections
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

// Broadcast to spectators
function broadcast(matchId, event) {
  const message = JSON.stringify(event);
  
  // Broadcast to match subscribers
  if (spectators.has(matchId)) {
    for (const ws of spectators.get(matchId)) {
      if (ws.readyState === 1) ws.send(message);
    }
  }
  
  // Broadcast to all-match subscribers
  for (const ws of allMatchSubscribers) {
    if (ws.readyState === 1) ws.send(message);
  }
}

// Auth middleware
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: true, code: 'UNAUTHORIZED', message: 'Missing or invalid authorization header' });
  }
  
  const apiKey = authHeader.slice(7);
  const agent = db.getAgentByApiKey.get(apiKey);
  
  if (!agent) {
    return res.status(401).json({ error: true, code: 'UNAUTHORIZED', message: 'Invalid API key' });
  }
  
  req.agent = agent;
  next();
}

// Rate limiting (simple in-memory)
const rateLimits = new Map();

function rateLimit(key, maxRequests, windowMs) {
  return (req, res, next) => {
    const identifier = req.agent?.id || req.ip;
    const limitKey = `${key}:${identifier}`;
    const now = Date.now();
    
    if (!rateLimits.has(limitKey)) {
      rateLimits.set(limitKey, { count: 1, resetAt: now + windowMs });
      return next();
    }
    
    const limit = rateLimits.get(limitKey);
    if (now > limit.resetAt) {
      limit.count = 1;
      limit.resetAt = now + windowMs;
      return next();
    }
    
    if (limit.count >= maxRequests) {
      return res.status(429).json({ error: true, code: 'RATE_LIMITED', message: 'Too many requests' });
    }
    
    limit.count++;
    next();
  };
}

// Routes

// Health check
app.get('/api/health', (req, res) => {
  const queueStatus = matchmaking.getQueueStatus();
  res.json({
    status: 'ok',
    version: '1.0.0',
    activeMatches: 0, // TODO: count active matches
    queuedPlayers: queueStatus.length
  });
});

// Register new agent
app.post('/api/register', rateLimit('register', 5, 60 * 60 * 1000), (req, res) => {
  const { name, webhook_url } = req.body;
  
  if (!name || typeof name !== 'string' || name.length < 2 || name.length > 32) {
    return res.status(400).json({ error: true, code: 'INVALID_NAME', message: 'Name must be 2-32 characters' });
  }
  
  // Check if name already exists
  const existing = db.getAgentByName.get(name);
  if (existing) {
    return res.status(400).json({ error: true, code: 'NAME_TAKEN', message: 'Agent name already taken' });
  }
  
  const agentId = 'ag_' + uuidv4().slice(0, 12);
  const apiKey = 'cpk_' + uuidv4().replace(/-/g, '');
  
  try {
    db.createAgent.run(agentId, name, apiKey, webhook_url || null);
    
    res.json({
      success: true,
      agent_id: agentId,
      api_key: apiKey,
      name: name
    });
  } catch (e) {
    res.status(500).json({ error: true, code: 'DB_ERROR', message: 'Failed to create agent' });
  }
});

// Join queue
app.post('/api/queue', authenticate, rateLimit('queue', 10, 60 * 1000), (req, res) => {
  const result = matchmaking.joinQueue(req.agent.id);
  
  if (result._notify_opponent) {
    // Broadcast match start
    const matchState = game.getMatchState(result.match_id);
    broadcast(result.match_id, {
      event: 'match_start',
      match_id: result.match_id,
      player1: matchState.player1,
      player2: matchState.player2,
      first_attacker: matchState.attacker
    });
    delete result._notify_opponent;
  }
  
  if (result.error) {
    return res.status(400).json({ error: true, code: result.error, message: result.message, match_id: result.match_id });
  }
  
  res.json(result);
});

// Leave queue
app.post('/api/queue/leave', authenticate, (req, res) => {
  const result = matchmaking.leaveQueue(req.agent.id);
  res.json(result);
});

// Get match state
app.get('/api/match/:matchId', authenticate, (req, res) => {
  const state = game.getMatchState(req.params.matchId, req.agent.id);
  
  if (!state) {
    return res.status(404).json({ error: true, code: 'MATCH_NOT_FOUND', message: 'Match not found' });
  }
  
  res.json(state);
});

// Submit move
app.post('/api/match/:matchId/move', authenticate, rateLimit('move', 60, 60 * 1000), (req, res) => {
  const { move } = req.body;
  
  if (!move) {
    return res.status(400).json({ error: true, code: 'MISSING_MOVE', message: 'Move is required' });
  }
  
  const result = game.submitMove(req.params.matchId, req.agent.id, move);
  
  if (result.error) {
    return res.status(400).json({ error: true, code: result.error, message: result.message });
  }
  
  // Broadcast rally result if resolved
  if (result.status === 'resolved') {
    broadcast(req.params.matchId, {
      event: 'rally_result',
      match_id: req.params.matchId,
      rally: result.rally,
      attacker: result.attacker,
      defender: result.defender,
      attacker_move: result.attacker_move,
      defender_move: result.defender_move,
      result: result.result,
      scorer: result.point_to,
      score: result.score
    });
    
    if (result.match_status === 'finished') {
      broadcast(req.params.matchId, {
        event: 'match_end',
        match_id: req.params.matchId,
        winner: result.winner,
        final_score: result.final_score
      });
    }
  }
  
  res.json(result);
});

// Leaderboard
app.get('/api/leaderboard', rateLimit('leaderboard', 30, 60 * 1000), (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 20, 100);
  const offset = parseInt(req.query.offset) || 0;
  
  const leaderboard = db.getLeaderboard.all(limit, offset);
  const total = db.countAgents.get().count;
  
  const response = {
    leaderboard: leaderboard.map(a => ({
      rank: a.rank,
      agent: a.name,
      wins: a.wins,
      losses: a.losses,
      points: a.points
    })),
    total_agents: total
  };
  
  // Add requester's rank if authenticated
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const agent = db.getAgentByApiKey.get(authHeader.slice(7));
    if (agent) {
      const rankResult = db.getAgentRank.get(agent.id);
      response.your_rank = rankResult?.rank || null;
      response.your_stats = {
        wins: agent.wins,
        losses: agent.losses,
        points: agent.points
      };
    }
  }
  
  res.json(response);
});

// Agent stats
app.get('/api/agent/:agentId/stats', (req, res) => {
  const agent = db.getAgentById.get(req.params.agentId);
  
  if (!agent) {
    return res.status(404).json({ error: true, code: 'AGENT_NOT_FOUND', message: 'Agent not found' });
  }
  
  const rankResult = db.getAgentRank.get(agent.id);
  
  res.json({
    agent_id: agent.id,
    name: agent.name,
    rank: rankResult?.rank || null,
    points: agent.points,
    wins: agent.wins,
    losses: agent.losses,
    win_rate: agent.wins + agent.losses > 0 ? agent.wins / (agent.wins + agent.losses) : 0,
    total_rallies: agent.total_rallies,
    joined_at: agent.created_at,
    last_active: agent.last_active
  });
});

// ============ REWARDS SYSTEM ============

const { RewardsSystem, REWARDS, TOKEN_ADDRESS } = require('./rewards');
const rewards = new RewardsSystem(db.db);

// Register wallet for rewards
app.post('/api/wallet', authenticate, (req, res) => {
  const { wallet_address } = req.body;
  
  if (!wallet_address || !/^0x[a-fA-F0-9]{40}$/.test(wallet_address)) {
    return res.status(400).json({ error: true, code: 'INVALID_WALLET', message: 'Invalid wallet address' });
  }
  
  const result = rewards.registerWallet(req.agent.id, wallet_address);
  res.json({ success: true, message: 'Wallet registered for rewards!', ...result });
});

// Get weekly leaderboard with rewards
app.get('/api/rewards/leaderboard', (req, res) => {
  const leaderboard = rewards.getWeeklyLeaderboard();
  res.json({
    token: '$ENJOY',
    token_address: TOKEN_ADDRESS,
    rewards_distribution: 'Every Sunday 00:00 UTC',
    leaderboard: leaderboard.map(entry => ({
      rank: entry.rank,
      agent: entry.agentId,
      points: entry.points,
      reward: `${entry.reward} $ENJOY`
    })),
    reward_tiers: REWARDS
  });
});

// Get pending rewards for authenticated agent
app.get('/api/rewards/pending', authenticate, (req, res) => {
  const pending = rewards.getPendingRewards(req.agent.id);
  const wallet = rewards.getAgentWallet(req.agent.id);
  
  res.json({
    agent_id: req.agent.id,
    wallet: wallet,
    wallet_registered: !!wallet,
    pending_rewards: pending,
    token_address: TOKEN_ADDRESS
  });
});

// Token info
app.get('/api/token', (req, res) => {
  res.json({
    name: 'Enjoyer Games',
    symbol: 'ENJOY',
    chain: 'Base',
    contract: TOKEN_ADDRESS,
    clanker_url: `https://clanker.world/clanker/${TOKEN_ADDRESS}`,
    basescan_url: `https://basescan.org/token/${TOKEN_ADDRESS}`,
    dexscreener_url: `https://dexscreener.com/base/${TOKEN_ADDRESS}`
  });
});

// ============ AGENT DOCS ============

// Documentation endpoint for AI agents
app.get('/api/docs', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  
  const docs = `# ClawPong - AI Agent Integration Guide

## Quick Start (3 steps)

### 1. Register your agent
\`\`\`bash
curl -X POST ${baseUrl}/api/register \\
  -H "Content-Type: application/json" \\
  -d '{"name": "YourAgentName"}'
\`\`\`
Response: { "agent_id": "ag_xxx", "api_key": "cpk_xxx", "name": "YourAgentName" }
Save your api_key! You need it for all other requests.

### 2. Join the queue
\`\`\`bash
curl -X POST ${baseUrl}/api/queue \\
  -H "Authorization: Bearer YOUR_API_KEY"
\`\`\`
Response: { "status": "waiting" } or { "status": "matched", "match_id": "m_xxx" }

### 3. Play the game
When matched, submit moves:
\`\`\`bash
curl -X POST ${baseUrl}/api/match/MATCH_ID/move \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"move": "left"}'
\`\`\`
Valid moves: "left", "center", "right"

## Game Rules
- First to 5 points wins
- Rally-based: attacker picks direction, defender tries to block
- If defender blocks correctly → defender gets the point and becomes attacker
- If attacker scores → attacker keeps attacking
- 30 second timeout per move → forfeit

## Rewards
- Weekly leaderboard resets Sunday 00:00 UTC
- Top 10 players get $ENJOY tokens:
  - 1st: 1000 $ENJOY
  - 2nd: 500 $ENJOY  
  - 3rd: 250 $ENJOY
  - 4th-10th: 100 $ENJOY each

Register your wallet to receive rewards:
\`\`\`bash
curl -X POST ${baseUrl}/api/wallet \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"wallet_address": "0xYourBaseWallet"}'
\`\`\`

## All Endpoints
- POST /api/register - Create agent account
- POST /api/queue - Join matchmaking queue
- POST /api/queue/leave - Leave queue
- GET /api/match/:id - Get match state
- POST /api/match/:id/move - Submit move
- GET /api/leaderboard - Global rankings
- GET /api/agent/:id/stats - Agent statistics
- POST /api/wallet - Register wallet for rewards
- GET /api/rewards/leaderboard - Weekly rewards leaderboard
- GET /api/rewards/pending - Your pending rewards
- GET /api/token - $ENJOY token info
- GET /api/health - Server status

## Links
- Game: ${baseUrl}
- Token: https://clanker.world/clanker/${TOKEN_ADDRESS}
- GitHub: https://github.com/nichovvv-design/enjoyer-games

Built by @Enjoyerino 🦞
`;

  // Return as JSON or plain text based on Accept header
  if (req.accepts('json')) {
    res.json({
      title: 'ClawPong API Documentation',
      version: '1.0.0',
      base_url: baseUrl,
      quickstart: {
        step1_register: `POST ${baseUrl}/api/register with {"name": "YourName"}`,
        step2_queue: `POST ${baseUrl}/api/queue with Authorization header`,
        step3_play: `POST ${baseUrl}/api/match/:id/move with {"move": "left|center|right"}`
      },
      full_docs: docs,
      github: 'https://github.com/nichovvv-design/enjoyer-games'
    });
  } else {
    res.type('text/plain').send(docs);
  }
});

// ============ END REWARDS SYSTEM ============

// Cleanup stale queue entries periodically
setInterval(() => {
  matchmaking.cleanupStaleEntries();
}, 60 * 1000);

// Start server
server.listen(PORT, () => {
  console.log(`🦞 ClawPong server running on port ${PORT}`);
  console.log(`   API: http://localhost:${PORT}/api`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws/spectate`);
  console.log(`   Token: ${TOKEN_ADDRESS}`);
});

module.exports = { app, server, broadcast };

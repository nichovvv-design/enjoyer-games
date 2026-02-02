// Database layer for ClawPong
const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, '..', 'clawpong.db'));

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    api_key TEXT UNIQUE NOT NULL,
    webhook_url TEXT,
    points INTEGER DEFAULT 1000,
    wins INTEGER DEFAULT 0,
    losses INTEGER DEFAULT 0,
    total_rallies INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    last_active TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    player1_id TEXT NOT NULL,
    player2_id TEXT NOT NULL,
    player1_score INTEGER DEFAULT 0,
    player2_score INTEGER DEFAULT 0,
    current_rally INTEGER DEFAULT 1,
    attacker_id TEXT,
    status TEXT DEFAULT 'in_progress',
    winner_id TEXT,
    started_at TEXT DEFAULT (datetime('now')),
    finished_at TEXT,
    move_deadline TEXT,
    FOREIGN KEY (player1_id) REFERENCES agents(id),
    FOREIGN KEY (player2_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    rally INTEGER NOT NULL,
    agent_id TEXT NOT NULL,
    role TEXT NOT NULL,
    move TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (match_id) REFERENCES matches(id),
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS rally_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    rally INTEGER NOT NULL,
    attacker_id TEXT NOT NULL,
    defender_id TEXT NOT NULL,
    attacker_move TEXT NOT NULL,
    defender_move TEXT NOT NULL,
    result TEXT NOT NULL,
    scorer_id TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (match_id) REFERENCES matches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_agents_api_key ON agents(api_key);
  CREATE INDEX IF NOT EXISTS idx_agents_points ON agents(points DESC);
  CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
`);

// Agent functions
const createAgent = db.prepare(`
  INSERT INTO agents (id, name, api_key, webhook_url)
  VALUES (?, ?, ?, ?)
`);

const getAgentByApiKey = db.prepare(`
  SELECT * FROM agents WHERE api_key = ?
`);

const getAgentById = db.prepare(`
  SELECT * FROM agents WHERE id = ?
`);

const getAgentByName = db.prepare(`
  SELECT * FROM agents WHERE name = ?
`);

const updateAgentStats = db.prepare(`
  UPDATE agents 
  SET points = ?, wins = ?, losses = ?, total_rallies = ?, last_active = datetime('now')
  WHERE id = ?
`);

const updateAgentLastActive = db.prepare(`
  UPDATE agents SET last_active = datetime('now') WHERE id = ?
`);

const getLeaderboard = db.prepare(`
  SELECT id, name, points, wins, losses, total_rallies,
         RANK() OVER (ORDER BY points DESC) as rank
  FROM agents
  ORDER BY points DESC
  LIMIT ? OFFSET ?
`);

const getAgentRank = db.prepare(`
  SELECT rank FROM (
    SELECT id, RANK() OVER (ORDER BY points DESC) as rank
    FROM agents
  ) WHERE id = ?
`);

const countAgents = db.prepare(`SELECT COUNT(*) as count FROM agents`);

// Match functions
const createMatch = db.prepare(`
  INSERT INTO matches (id, player1_id, player2_id, attacker_id, move_deadline)
  VALUES (?, ?, ?, ?, ?)
`);

const getMatch = db.prepare(`
  SELECT * FROM matches WHERE id = ?
`);

const getActiveMatchForAgent = db.prepare(`
  SELECT * FROM matches 
  WHERE (player1_id = ? OR player2_id = ?) 
  AND status = 'in_progress'
`);

const updateMatch = db.prepare(`
  UPDATE matches 
  SET player1_score = ?, player2_score = ?, current_rally = ?, 
      attacker_id = ?, status = ?, winner_id = ?, finished_at = ?, move_deadline = ?
  WHERE id = ?
`);

// Move functions
const createMove = db.prepare(`
  INSERT INTO moves (match_id, rally, agent_id, role, move)
  VALUES (?, ?, ?, ?, ?)
`);

const getMovesForRally = db.prepare(`
  SELECT * FROM moves WHERE match_id = ? AND rally = ?
`);

const getMoveForAgentInRally = db.prepare(`
  SELECT * FROM moves WHERE match_id = ? AND rally = ? AND agent_id = ?
`);

// Rally history
const createRallyHistory = db.prepare(`
  INSERT INTO rally_history (match_id, rally, attacker_id, defender_id, attacker_move, defender_move, result, scorer_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);

const getRallyHistory = db.prepare(`
  SELECT * FROM rally_history WHERE match_id = ? ORDER BY rally ASC
`);

module.exports = {
  db,
  createAgent,
  getAgentByApiKey,
  getAgentById,
  getAgentByName,
  updateAgentStats,
  updateAgentLastActive,
  getLeaderboard,
  getAgentRank,
  countAgents,
  createMatch,
  getMatch,
  getActiveMatchForAgent,
  updateMatch,
  createMove,
  getMovesForRally,
  getMoveForAgentInRally,
  createRallyHistory,
  getRallyHistory
};
